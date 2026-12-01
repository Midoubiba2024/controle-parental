package fr.controleparental.child.service

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.IBinder
import android.widget.Toast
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
import fr.controleparental.child.enforce.Decision
import fr.controleparental.child.enforce.EnforcementManager
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.PolicyClient
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.location.LocationCoordinator
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Service de premier plan affichant une notification PERSISTANTE de supervision,
 * et exécutant la boucle d'APPLICATION DES RÈGLES (LOT 2).
 *
 * Garde-fou anti-stalkerware central (docs/02-CONFORMITE.md) : la supervision est
 * VISIBLE et non masquable. Cette unique notification couvre à la fois
 * l'observation (LOT 1) et l'application des règles (LOT 2).
 *
 * Boucle (tant que le service vit) :
 *   * ~3 s  : évalue l'app au premier plan → affiche/masque l'overlay de blocage
 *   * ~15 s : récupère et applique les commandes parent (pause/verrouillage/…)
 *   * ~5 min: resynchronise les règles + applique les suspensions (Renforcé)
 * Repli fiable sous Doze pour la collecte via WorkManager (MetricsWorker) ;
 * accélération par push FCM prévue au LOT 5 (le modèle ne dépend pas de FCM).
 *
 * LOT 13d — tenue du service : type `specialUse` (+ `location`, essayé en premier
 * dès que la permission est accordée), relance après redémarrage / mise à jour
 * (BootReceiver), par une tâche périodique (SupervisionWatchdog) et à chaque retour
 * de l'app au premier plan (MainActivity). S'il ne peut pas tourner, l'enfant et
 * le parent en sont informés ; rien n'est collecté sans notification visible.
 * L'accès effectif à la position app fermée est mémorisé ([locationAccessEffective]).
 */
class SupervisionService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var loopStarted = false
    private var timedOut = false
    /** Cette instance a atteint le premier plan (sinon : démarrage refusé, déjà géré). */
    private var reachedForeground = false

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
        // LOT 13d — type de service calculé À L'EXÉCUTION (FgsPolicy, matrice dans
        // docs/15-LOT13-FIABILITE.md) : `specialUse` toujours (démarrable depuis le
        // redémarrage sous Android 15, sans limite de 6 h). S5 — `location` est
        // ESSAYÉ EN PREMIER dès que la permission est accordée, même app fermée :
        // Android décide, exemptions comprises (sous Android 14+, un refus est une
        // SecurityException, rattrapée ci-dessous). Le dernier essai n'a aucune
        // condition préalable : le service ne tombe jamais à cause de la
        // localisation. L'app relance le service à chaque retour au premier plan
        // (MainActivity.onResume) : le type `location` y est alors accordé et le
        // service le garde app fermée.
        // Intention nulle = relance par le système (START_STICKY). App à l'écran =
        // origine « app », quel que soit le demandeur.
        val origin = FgsPolicy.originFor(appOnScreen(this), intent?.getStringExtra(EXTRA_ORIGIN))
        val locationClient = LocationClient(this)
        val hasLocationPermission = locationClient.hasAnyLocationPermission()
        val attempts = FgsPolicy.typeAttempts(Build.VERSION.SDK_INT, hasLocationPermission)
        val notification = buildNotification()
        var started = false
        for (type in attempts) {
            try {
                ServiceCompat.startForeground(this, NOTIF_ID, notification, type)
                started = true
                break
            } catch (_: Exception) {
                // SecurityException (type refusé dans cet état) ou
                // ForegroundServiceStartNotAllowedException (API 31+, démarrage en
                // arrière-plan refusé) : on essaie le type suivant.
            }
        }
        if (!started) {
            // Android refuse le démarrage (origine : $origin). AUCUNE règle n'est
            // appliquée et rien n'est collecté : l'enfant le voit (notification
            // « ouvre l'application »), le parent aussi (état de l'appareil).
            foregroundActive = false
            locationAccessEffective = false
            SupervisionWatchdog.onStartRefused(applicationContext, origin)
            stopSelf()
            return START_NOT_STICKY
        }
        foregroundActive = true
        reachedForeground = true
        // S5 — accès EFFECTIF à la position app fermée, d'après le type RÉELLEMENT
        // obtenu (sous Android 11–13, `location` est accepté en arrière-plan mais
        // sans accès). Lu par LocationCoordinator : sans accès, « Localiser » répond
        // « ouvre l'application » au lieu d'un faux « localisation impossible », et
        // un SOS repris le dit à l'enfant.
        locationAccessEffective = FgsPolicy.locationEffective(
            sdk = Build.VERSION.SDK_INT,
            obtainedType = obtainedForegroundType(),
            origin = origin,
            deviceOwner = runCatching { reinforced.isDeviceOwner() }.getOrDefault(false),
            hasLocationPermission = hasLocationPermission,
            hasBackgroundLocation = locationClient.hasBackground(),
            wasEffective = locationAccessEffective,
        )
        SupervisionWatchdog.onStarted(applicationContext)
        // Collecte planifiée (et un passage immédiat) au PREMIER démarrage de cette
        // instance seulement : le service est relancé à chaque retour de l'app au
        // premier plan (MainActivity.onResume), ce qui ne doit pas déclencher une
        // collecte à chaque ouverture.
        if (!loopStarted) {
            loopStarted = true
            MetricsWorker.schedule(this)
            scope.launch { loop() }
        }
        return START_STICKY
    }

    /**
     * LOT 13d — limite de durée d'Android (Android 15 : 6 h par 24 h pour certains
     * types, dont l'ancien `dataSync`). Le type `specialUse` n'y est pas soumis ;
     * si le système l'appelle quand même, on s'arrête PROPREMENT dans le délai
     * imposé (sinon l'app est tuée) et on prévient l'enfant et le parent.
     */
    override fun onTimeout(startId: Int, fgsType: Int) { handleTimeout() }

    /** Variante Android 14 (services de courte durée). */
    override fun onTimeout(startId: Int) { handleTimeout() }

    /** Type de service de premier plan réellement obtenu (Android 10+ ; aucun avant). */
    private fun obtainedForegroundType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) foregroundServiceType else FgsPolicy.TYPE_NONE

    private fun handleTimeout() {
        timedOut = true
        foregroundActive = false
        locationAccessEffective = false
        SupervisionWatchdog.onTimedOut(applicationContext)
        runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
        stopSelf()
    }

    override fun onDestroy() {
        foregroundActive = false
        locationAccessEffective = false
        scope.cancel()
        runCatching { overlay.hide() }
        batteryReceiver?.let { runCatching { unregisterReceiver(it) } }
        // Arrêt non voulu (tué par le système…) d'un appareil toujours enrôlé : la
        // surveillance tente une relance et, à défaut, prévient l'enfant et le parent.
        // Seulement si ce service a réellement tourné au premier plan : après un
        // démarrage refusé (déjà signalé par onStartRefused), une vérification
        // rapprochée relancerait le même refus toutes les 20 s ; la tâche périodique
        // (15 min) s'en charge.
        if (!timedOut && reachedForeground) SupervisionWatchdog.onDestroyed(applicationContext)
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
        var tick = 0L
        while (scope.isActive) {
            // Plus enrôlé (session perdue ou appareil retiré par le parent, LOT 12) :
            // overlay levé, aucune requête. Tant que le démontage (Unenrollment)
            // n'a pas levé les restrictions, la notification RESTE visible : c'est
            // Unenrollment qui arrête le service, en dernier. S'il n'y a rien à
            // démonter, on s'arrête tout de suite.
            val store = SupervisionStore(this)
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
                delay(TICK_MS)
                continue
            }

            if (tick % SYNC_EVERY == 0L) {
                runCatching { syncRules() }
                runCatching { location.onSync() }   // réglages + ré-enregistrement geofences
            }
            if (tick % COMMANDS_EVERY == 0L) {
                runCatching { executor.processPending() }
                runCatching { executor.processMessages() }  // messages parent (LOT 5)
                // LOT 13b : filtrage coupé → état remonté + « demande de réactivation ».
                // Dans sa PROPRE coroutine : ses appels réseau ne doivent jamais retarder
                // l'écran de pause ni l'accès au 112 (FilterWatchdog ne se chevauche pas).
                scope.launch { runCatching { FilterWatchdog.tick(this@SupervisionService) } }
            }
            // Localisation : relevé périodique (si activé) + diffusion SOS live.
            // Le coordinateur borne lui-même ses cadences, l'appel à chaque tick
            // est donc bon marché.
            runCatching { location.onTick() }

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

            val res = runCatching { manager.evaluateForeground() }.getOrNull()
            withContext(Dispatchers.Main) { applyDecision(res) }

            tick++
            delay(TICK_MS)
        }
    }

    private suspend fun syncRules() {
        // Enrôlement capturé AVANT le réseau : si un démontage survient pendant la
        // synchro, rien n'est réappliqué ensuite (Unenrollment.ifStillEnrolled).
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        val installed = runCatching { AppInventoryCollector(this).collect().map { it.packageName }.toSet() }
            .getOrDefault(emptySet())
        val fetched = policyClient.fetchRules()
        Unenrollment.ifStillEnrolled(deviceId) {
            // LOT 13d (T10) : texte compréhensible dans le dialogue « appli en pause /
            // réglage verrouillé », posé AVANT les suspensions (règles reçues ou cache).
            runCatching { reinforced.applySupportMessages(enrolled = true) }
            if (fetched != null) {
                val cache = PolicyCache(this)
                policyClient.commitToCache(cache, fetched, installed)
                manager.setRules(fetched.ruleSet)
                manager.applyStaticSuspensions(reinforced, installed)
                reinforced.setSystemSettingsLock(fetched.ruleSet.policy?.lockSystemSettings == true)
            } else {
                manager.loadFromCache()
            }
        }
    }

    /** Doit s'exécuter sur le thread principal (WindowManager). */
    private fun applyDecision(res: Pair<String, Decision>?) {
        if (res == null) { overlay.hide(); return }
        val (pkg, decision) = res
        if (decision.blocked) {
            overlay.show(decision) { scope.launch { requestExtraTime(pkg) } }
        } else {
            overlay.hide()
        }
    }

    private suspend fun requestExtraTime(pkg: String) {
        val payload = JSONObject().put("minutes", 15).put("scope", "app").put("package_name", pkg)
        val ok = policyClient.createRequest("extra_time", payload, null)
        withContext(Dispatchers.Main) {
            Toast.makeText(
                this@SupervisionService,
                getString(if (ok) R.string.extra_time_request_sent else R.string.extra_time_request_failed),
                Toast.LENGTH_SHORT,
            ).show()
        }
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
        private const val TICK_MS = 3_000L
        private const val COMMANDS_EVERY = 5L     // ~15 s
        private const val SYNC_EVERY = 100L       // ~5 min
        const val EXTRA_ORIGIN = "origin"

        /**
         * L'app est-elle à l'écran (activité au premier plan) ? Android donne alors
         * la position « pendant l'utilisation », et un démarrage du service à ce
         * moment compte comme « app ouverte » (FgsPolicy.originFor).
         */
        fun appOnScreen(context: Context): Boolean = runCatching {
            val info = ActivityManager.RunningAppProcessInfo()
            ActivityManager.getMyMemoryState(info)
            info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        }.getOrDefault(false)

        /**
         * Service au premier plan dans ce processus (vrai après un startForeground
         * réussi, faux à la destruction). Nécessaire mais PAS suffisant : voir
         * [supervisionVisible].
         */
        @Volatile
        var foregroundActive: Boolean = false
            private set

        /**
         * S5 — Le service a-t-il un accès EFFECTIF à la position, même app fermée
         * (FgsPolicy.locationEffective) ? Recalculé à chaque passage au premier plan ;
         * faux quand le service ne tourne pas. Lu par LocationCoordinator
         * (LocationAccess.classify).
         */
        @Volatile
        var locationAccessEffective: Boolean = false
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

        /**
         * Demande le démarrage. Retourne false si Android le refuse tout de suite
         * (API 31+ : démarrage en arrière-plan sans exemption) — l'appelant décide
         * alors quoi dire à l'enfant et au parent (SupervisionWatchdog).
         */
        fun start(context: Context, origin: FgsPolicy.Origin): Boolean {
            val intent = Intent(context, SupervisionService::class.java)
                .putExtra(EXTRA_ORIGIN, origin.wire)
            return runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }.isSuccess
        }
    }
}
