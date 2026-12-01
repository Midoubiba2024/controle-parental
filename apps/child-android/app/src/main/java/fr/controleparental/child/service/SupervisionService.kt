package fr.controleparental.child.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import fr.controleparental.child.location.LocationClient
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R
import fr.controleparental.child.data.AppInventoryCollector
import fr.controleparental.child.data.SupervisionSignal
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.filter.FilterWatchdog
import fr.controleparental.child.enforce.CommandExecutor
import fr.controleparental.child.enforce.PauseScreenController
import fr.controleparental.child.enforce.EnforcementManager
import fr.controleparental.child.enforce.NetworkCadence
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.PolicyClient
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.location.LocationCoordinator
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Service de premier plan affichant une notification PERSISTANTE de supervision,
 * et exécutant la boucle d'APPLICATION DES RÈGLES (LOT 2).
 *
 * Garde-fou anti-stalkerware central (docs/02-CONFORMITE.md) : la supervision est
 * VISIBLE et non masquable. Cette unique notification couvre à la fois
 * l'observation (LOT 1) et l'application des règles (LOT 2).
 *
 * Boucle (tant que le service vit) :
 *   * ~1 s  : évalue l'app au premier plan → affiche/masque l'écran de pause
 *             (boucle LOCALE : aucun appel réseau, LOT 13a)
 *   * ~15 s : récupère et applique les commandes parent (pause/verrouillage/…)
 *             et les réponses aux demandes — coroutine réseau séparée
 *   * ~5 min: resynchronise les règles + applique les suspensions (Renforcé)
 * Repli fiable sous Doze pour la collecte via WorkManager (MetricsWorker) ;
 * accélération par push FCM prévue au LOT 5 (le modèle ne dépend pas de FCM).
 */
class SupervisionService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var loopStarted = false

    private lateinit var overlay: BlockOverlay
    private lateinit var manager: EnforcementManager
    private lateinit var reinforced: ReinforcedEnforcer
    private lateinit var executor: CommandExecutor
    private lateinit var policyClient: PolicyClient
    private lateinit var location: LocationCoordinator

    // Receiver dynamique batterie faible (ACTION_BATTERY_LOW ne peut pas être
    // déclaré en manifeste pour un broadcast implicite depuis Android 8).
    private var batteryReceiver: BroadcastReceiver? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        // Objets touchant WindowManager créés sur le thread principal.
        overlay = BlockOverlay(this)
        manager = EnforcementManager(this).apply { loadFromCache() }
        reinforced = ReinforcedEnforcer(this)
        location = LocationCoordinator(this)
        executor = CommandExecutor(this, PolicyCache(this), reinforced, location)
        policyClient = PolicyClient(SupervisionStore(this))
        registerBatteryReceiver()
        // Filet LOT 12b : relancé par le système (START_STICKY) après un processus
        // tué en plein démontage → le rejouer, même si startForeground échoue ensuite.
        Unenrollment.resumeIfPending(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Type de service de premier plan calculé À L'EXÉCUTION : dataSync toujours
        // (observation L1), + location UNIQUEMENT si la permission est accordée ET
        // qu'on ne démarre PAS depuis le boot. Deux garde-fous Android 14/15 :
        //   * le type `location` exige la permission au démarrage (sinon crash) ;
        //   * depuis un BOOT_COMPLETED, démarrer un FGS `location` (et `dataSync`
        //     sous Android 15) est restreint → on n'y ajoute jamais `location`,
        //     et on entoure startForeground d'un try/catch (repli gracieux : le
        //     service always-on ne doit JAMAIS tomber à cause de la localisation).
        // Après l'octroi de la permission, l'app relance le service (foreground)
        // pour « upgrader » au type `location`.
        val fromBoot = intent?.getBooleanExtra(EXTRA_FROM_BOOT, false) == true
        var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        if (!fromBoot && LocationClient(this).hasAnyLocationPermission()) {
            type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        }
        try {
            ServiceCompat.startForeground(this, NOTIF_ID, buildNotification(), type)
            foregroundActive = true
        } catch (e: Exception) {
            // ForegroundServiceStartNotAllowedException (API 31+) / SecurityException :
            // démarrage FGS refusé dans cet état (ex. dataSync depuis le boot sur
            // Android 15). On s'arrête proprement ; le service repartira à la
            // prochaine ouverture de l'app (point d'entrée foreground).
            stopSelf()
            return START_NOT_STICKY
        }
        MetricsWorker.schedule(this)
        if (!loopStarted) { loopStarted = true; scope.launch { loop() } }
        return START_STICKY
    }

    override fun onDestroy() {
        foregroundActive = false
        scope.cancel()
        runCatching { overlay.hide() }
        batteryReceiver?.let { runCatching { unregisterReceiver(it) } }
        super.onDestroy()
    }

    private fun registerBatteryReceiver() {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action == Intent.ACTION_BATTERY_LOW) {
                    scope.launch { runCatching { location.onBatteryLow() } }
                }
            }
        }
        // ACTION_BATTERY_LOW est un broadcast système protégé (exempté de
        // l'obligation d'export sur Android 14) ; on passe NOT_EXPORTED par sûreté.
        ContextCompat.registerReceiver(
            this, receiver, IntentFilter(Intent.ACTION_BATTERY_LOW),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        batteryReceiver = receiver
    }

    private suspend fun loop() {
        // Une seule instance (ses préférences chiffrées sont coûteuses à ouvrir).
        val store = SupervisionStore(this)
        var tick = 0L
        var netJob: Job? = null
        var locationJob: Job? = null
        while (scope.isActive) {
            // Plus enrôlé (session perdue ou appareil retiré par le parent, LOT 12) :
            // overlay levé, aucune requête. Tant que le démontage (Unenrollment)
            // n'a pas levé les restrictions, la notification RESTE visible : c'est
            // Unenrollment qui arrête le service, en dernier. S'il n'y a rien à
            // démonter, on s'arrête tout de suite.
            if (!store.isEnrolled) {
                val pending = store.teardownPending
                withContext(Dispatchers.Main) {
                    overlay.hide()
                    if (!pending) {
                        loopStarted = false   // un ré-appairage relancera une boucle neuve
                        stopSelf()
                    }
                }
                if (!pending) return
                delay(SLOW_EVERY * EVAL_MS)
                continue
            }

            // LOT 13a — tout ce qui touche au RÉSEAU tourne HORS de cette boucle, dans
            // une coroutine à part jamais relancée tant qu'elle tourne : un mauvais
            // réseau ne fige plus l'écran de pause (appel décroché, retour à
            // l'accueil). Idem pour la localisation. Ordonnancement pur et testé
            // (NetworkCadence).
            val plan = NetworkCadence.plan(tick, SLOW_EVERY, netJob?.isActive == true, locationJob?.isActive == true)
            if (plan.launchNetwork) netJob = scope.launch { networkCycle() }
            // Localisation : relevé périodique (si activé) + diffusion SOS live.
            // Le coordinateur borne lui-même ses cadences.
            if (plan.launchLocation) locationJob = scope.launch { runCatching { location.onTick() } }
            if (plan.localSlowWork) localSlowWork(store)

            // LOT 13a — boucle LOCALE (aucun réseau), chaque seconde : l'appli au
            // premier plan est réévaluée (lecture incrémentale, rien écran éteint).
            // Génération lue AVANT l'évaluation : si l'enfant appuie sur « Appel
            // d'urgence » pendant ce temps, la décision calculée avant l'appui est
            // jetée (l'écran de pause ne repasse pas par-dessus le composeur).
            val gen = manager.generation()
            val res = runCatching { manager.evaluateForeground() }.getOrNull()
            val shown = withContext(Dispatchers.Main) { applyDecision(res, gen) }
            if (shown != null) runCatching { manager.onPauseScreenShown(shown, res?.pkg) }

            tick++
            delay(EVAL_MS)
        }
    }

    /** Toutes les ~3 s, sans réseau : notification de supervision et constat de visibilité. */
    private suspend fun localSlowWork(store: SupervisionStore) {
        val allowed = notificationsAllowed(this)
        // Notification balayée (possible en mode Standard sous Android 14+) :
        // on la republie — la supervision doit rester visible. Inutile si les
        // notifications sont coupées (rien ne s'afficherait).
        if (allowed) {
            try {
                withContext(Dispatchers.Main) {
                    // Jamais une notification orpheline après l'arrêt / le désenrôlement.
                    if (foregroundActive && scope.isActive && store.isEnrolled) republishIfDismissed()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
        }
        // Constat de visibilité : coupures OBSERVÉES enregistrées puis exclues de
        // la collecte (VisibilityGaps) — la veille du processeur n'en est pas une.
        runCatching { store.observeSupervision(supervisionVisible(this)) }
        // Notifications coupées : la collecte est suspendue (supervisionVisible) ;
        // le parent en est informé (perm_notifications=false, au plus 1×/h),
        // hors du chemin critique de l'overlay.
        if (!allowed) SupervisionSignal.reportNotificationsOffAsync(this, store)
    }

    // Cadences du réseau (horloge monotone ; null = jamais fait → tout de suite).
    private var lastFullSyncAt: Long? = null
    private var lastCommandsAt: Long? = null
    private val syncMutex = Mutex()
    private val policyCache by lazy { PolicyCache(this) }

    /**
     * Un cycle réseau (lancé toutes les ~3 s s'il n'en tourne pas déjà un) :
     *   * ~15 s : commandes et messages du parent, réponses aux demandes de
     *     l'enfant ; synchro LÉGÈRE des règles (sans inventaire) quand une demande
     *     vient d'être acceptée, toutes les 15 s écran de pause affiché, toutes les
     *     minutes écran allumé ;
     *   * ~5 min : synchro COMPLÈTE (inventaire, suspensions du mode Renforcé) et
     *     réglages de localisation.
     */
    private suspend fun networkCycle() {
        val now = SystemClock.elapsedRealtime()
        val due = NetworkCadence.due(now, lastFullSyncAt, lastCommandsAt, SYNC_MS, COMMANDS_MS)
        if (due.fullSync) {
            lastFullSyncAt = now
            runCatching { syncRules(full = true) }
            runCatching { location.onSync() }   // réglages + ré-enregistrement geofences
        }
        if (due.commands) {
            lastCommandsAt = now
            // LOT 13b : filtrage coupé → état remonté + « demande de réactivation ».
            // Lancée EN PREMIER, dans sa PROPRE coroutine : ni retardée par les
            // commandes ci-dessous, ni bloquante pour ce cycle ou l'écran de pause
            // (FilterWatchdog borne sa cadence, ne se chevauche pas).
            scope.launch { runCatching { FilterWatchdog.tick(this@SupervisionService) } }
            runCatching { executor.processPending() }
            runCatching { executor.processMessages() }  // messages parent (LOT 5)
            val approved = runCatching { manager.pollRequests(policyClient) }.getOrDefault(false)
            if (approved || manager.syncDue()) runCatching { syncRules(full = false) }
        }
    }

    /** Dernier inventaire RÉUSSI (synchro complète), réutilisé par la synchro légère. */
    @Volatile private var lastInstalled: Set<String>? = null

    /**
     * [full] : inventaire des applis (coûteux, toutes les ~5 min). Sinon synchro
     * LÉGÈRE : règles, bonus, validations, sans inventaire (la base des applis
     * connues n'est jamais figée sur une liste vide). Dans les DEUX cas, les
     * suspensions du mode Renforcé et le verrou des réglages sont réappliqués
     * (dernier inventaire réussi) : une appli débloquée ne reste pas suspendue
     * jusqu'à la synchro complète suivante.
     */
    private suspend fun syncRules(full: Boolean) {
        syncMutex.withLock { syncRulesLocked(full) }
    }

    private suspend fun syncRulesLocked(full: Boolean) {
        // Enrôlement capturé AVANT le réseau : si un démontage survient pendant la
        // synchro, rien n'est réappliqué ensuite (Unenrollment.ifStillEnrolled).
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        val inventory = if (full) {
            runCatching { AppInventoryCollector(this).collect().map { it.packageName }.toSet() }.getOrNull()
                ?.takeIf { it.isNotEmpty() }
        } else null
        if (inventory != null) lastInstalled = inventory
        val fetched = policyClient.fetchRules()
        Unenrollment.ifStillEnrolled(deviceId) {
            if (fetched != null) {
                // Base des applis connues : seulement d'après un inventaire de CE cycle.
                policyClient.commitToCache(policyCache, fetched, inventory ?: emptySet())
                manager.setRules(fetched.ruleSet)
                manager.applyStaticSuspensions(reinforced, inventory ?: lastInstalled ?: emptySet())
                reinforced.setSystemSettingsLock(fetched.ruleSet.policy?.lockSystemSettings == true)
            } else {
                manager.loadFromCache()
            }
        }
    }

    // LOT 13a — Écran de pause, avertissements et boutons (créé au premier usage,
    // sur le thread principal).
    private val pauseScreen by lazy { PauseScreenController(this, overlay, manager, policyClient, scope) }

    /**
     * Doit s'exécuter sur le thread principal (WindowManager). Renvoie l'état de
     * l'écran de pause, ou null si rien n'a été fait (service à l'arrêt, ou action
     * de l'enfant pendant l'évaluation : décision périmée).
     */
    private fun applyDecision(res: EnforcementManager.Evaluation?, gen: Long): Boolean? {
        if (!scope.isActive) return null
        if (manager.isStale(gen)) return null
        // Appareil désenrôlé entre deux passages : l'écran de pause se retire tout de suite.
        return pauseScreen.render(res.takeIf { SupervisionStore.current.value != null })
    }

    private fun republishIfDismissed() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.activeNotifications.none { it.id == NOTIF_ID }) nm.notify(NOTIF_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.supervision_channel),
                NotificationManager.IMPORTANCE_LOW,
            ).apply { description = getString(R.string.supervision_channel_description) }
            nm.createNotificationChannel(channel)
        }

        val openApp = android.app.PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            android.app.PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.supervision_notification_title))
            .setContentText(getString(R.string.supervision_notification_text))
            .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
            .setOngoing(true)            // non balayable
            .setContentIntent(openApp)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            // Affichée IMMÉDIATEMENT (Android 12+ peut différer de 10 s une
            // notification de service) : la supervision se voit dès le démarrage.
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "supervision"
        private const val NOTIF_ID = 1001
        private const val EVAL_MS = 1_000L        // écran de pause : évaluation locale ~1 s
        private const val SLOW_EVERY = 3L         // travaux lents (notification, réseau) ~3 s
        private const val COMMANDS_MS = 15_000L   // commandes, messages, demandes
        private const val SYNC_MS = 300_000L      // synchro complète des règles ~5 min
        const val EXTRA_FROM_BOOT = "from_boot"

        /**
         * Service au premier plan dans ce processus (vrai après un startForeground
         * réussi, faux à la destruction). Nécessaire mais PAS suffisant : voir
         * [supervisionVisible].
         */
        @Volatile
        var foregroundActive: Boolean = false
            private set

        @Volatile private var visibleCheckedAt = 0L
        @Volatile private var visibleCached = false
        private const val VISIBLE_TTL_MS = 5_000L

        /**
         * La notification de supervision est-elle RÉELLEMENT visible ? Service au
         * premier plan ET notifications autorisées (POST_NOTIFICATIONS, Android 13+)
         * ET canal « supervision » non coupé ET notification présente (non balayée,
         * Android 14+). Invariant de transparence (LOT 12b) : collecte, analyse
         * bien-être, journal DNS et transitions de zones ÉCHOUENT FERMÉ si faux
         * (rien n'est mis en file pour plus tard). Résultat gardé 5 s (appelé par
         * paquet DNS et par notification reçue).
         */
        fun supervisionVisible(context: Context): Boolean {
            if (!foregroundActive) return false
            val now = System.currentTimeMillis()
            if (now - visibleCheckedAt < VISIBLE_TTL_MS) return visibleCached
            val visible = runCatching { notificationShown(context) && notificationsAllowed(context) }
                .getOrDefault(false)
            visibleCached = visible
            visibleCheckedAt = now
            return visible
        }

        /** Notifications de l'app autorisées et canal « supervision » non coupé. */
        fun notificationsAllowed(context: Context): Boolean {
            if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                val ch = nm.getNotificationChannel(CHANNEL_ID)
                if (ch != null && ch.importance == NotificationManager.IMPORTANCE_NONE) return false
            }
            return true
        }

        private fun notificationShown(context: Context): Boolean {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            return nm.activeNotifications.any { it.id == NOTIF_ID }
        }

        /** Arrêt (désenrôlement) : la notification de supervision disparaît. */
        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, SupervisionService::class.java)) }
        }

        fun start(context: Context, fromBoot: Boolean = false) {
            val intent = Intent(context, SupervisionService::class.java)
                .putExtra(EXTRA_FROM_BOOT, fromBoot)
            // Le démarrage lui-même peut être refusé depuis certains états (boot
            // Android 15) → runCatching pour ne pas faire tomber l'appelant.
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }
        }
    }
}
