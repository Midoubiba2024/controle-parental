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
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import fr.controleparental.child.BuildConfig
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.location.LocationClient
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R
import fr.controleparental.child.compliance.CallConsentSync
import fr.controleparental.child.data.AppInventoryCollector
import fr.controleparental.child.data.ChildProfileStore
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.data.DeviceStatusCollector
import fr.controleparental.child.data.DirectAckClient
import fr.controleparental.child.data.DirectMode
import fr.controleparental.child.data.LocationAckClient
import fr.controleparental.child.data.ReportAckClient
import fr.controleparental.child.data.ReportPrefs
import fr.controleparental.child.data.ReportRunner
import fr.controleparental.child.data.ReportTrigger
import fr.controleparental.child.data.StatusRows
import fr.controleparental.child.data.SupervisionSignal
import fr.controleparental.child.data.SyncHint
import fr.controleparental.child.data.SyncHintClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.filter.FilterWatchdog
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.enforce.CommandExecutor
import fr.controleparental.child.enforce.PauseScreenController
import fr.controleparental.child.enforce.EnforcementManager
import fr.controleparental.child.enforce.NetworkCadence
import fr.controleparental.child.enforce.NetworkRecovery
import fr.controleparental.child.filter.LocalDnsVpnService
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.PolicyClient
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.enforce.RingController
import fr.controleparental.child.location.LocationAckMemo
import fr.controleparental.child.location.LocationCoordinator
import fr.controleparental.child.location.LocationRepository
import fr.controleparental.child.update.AppUpdater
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
import java.util.concurrent.atomic.AtomicReference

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
 *             et les réponses aux demandes — coroutine réseau séparée ; lit le
 *             signal « règles modifiées » (LOT 17) et resynchronise aussitôt
 *   * ~5 min: resynchronise les règles + applique les suspensions (Renforcé)
 *   * RELEVÉ (LOT 17) : à la fréquence choisie par le parent (1 à 240 min), dans
 *             sa propre coroutine, et tout de suite sur événement (autorisation
 *             accordée ou retirée, démarrage, retour du réseau, ouverture de
 *             l'appli, « Actualiser maintenant ») ; le SOS et les commandes n'y
 *             sont jamais soumis
 *   * MODE DIRECT (LOT 30) : console d'un parent ouverte → relevé chaque minute ;
 *             page « Règles d'accès » ouverte ou téléphone qui sonne → commandes
 *             relevées toutes les 2 à 3 s, dans leur propre coroutine
 * Filet de secours sous Doze / service arrêté : WorkManager horaire (MetricsWorker).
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
    private var shutdownReceiver: android.content.BroadcastReceiver? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        // Objets touchant WindowManager créés sur le thread principal.
        overlay = BlockOverlay(this)
        manager = EnforcementManager(this).apply { loadFromCache() }
        enforcement = manager
        reinforced = ReinforcedEnforcer(this)
        location = LocationCoordinator(this)
        executor = CommandExecutor(this, PolicyCache(this), reinforced, location)
        // LOT 21 (S19.1) — extinction propre : décalage de l'heure mesuré jusqu'au bout.
        shutdownReceiver = ClockChangeReceiver.registerShutdown(this)
        policyClient = PolicyClient(SupervisionStore(this))
        registerBatteryReceiver()
        registerNetworkCallback()
        // LOT 19 : le message des parents et l'écran « Arrêter la sonnerie » ne se
        // posent jamais par-dessus un écran d'urgence du système.
        AttentionCoordinator.foregroundProbe = { manager.foregroundProbe() }
        // LOT 19 × LOT 16 : jamais par-dessus l'écran de pause (son 112 fixé en haut).
        AttentionCoordinator.pauseScreenProbe = { overlay.isShowing }
        // Stockage chiffré et état d'enrôlement préparés hors du fil principal.
        AttentionCoordinator.warmUp(this)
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
        if (!loopStarted) {
            FilterWatchdog.afterRestart(origin == FgsPolicy.Origin.UPDATE)
            scope.launch { awaitNotification(); runCatching { FilterWatchdog.tick(this@SupervisionService) } }
        }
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
            // LOT 17 — relevé au démarrage (redémarrage du téléphone, appairage,
            // relance) par la boucle ; la tâche horaire reste en filet de secours.
            requestReport(applicationContext, ReportTrigger.Reason.START)
            MetricsWorker.schedule(this)
            // Lot B1 — enregistrement du réveil instantané au démarrage du service.
            scope.launch(Dispatchers.IO) { runCatching { fr.controleparental.child.sync.DeviceWakeClient.register(applicationContext) } }
            scope.launch { awaitNotification(); loop() }
        } else if (origin == FgsPolicy.Origin.APP) {
            // L'enfant rouvre l'appli : relevé si le dernier a plus de 2 min (#40).
            requestReport(applicationContext, ReportTrigger.Reason.APP_OPENED)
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
        releaseWakeLock()
        if (enforcement === manager) enforcement = null
        locationAccessEffective = false
        scope.cancel()
        DirectMode.clear()
        runCatching { overlay.hide() }
        // LOT 19 : plus de boucle pour surveiller la carte du message / l'écran de
        // sonnerie : ils sont retirés, et le premier plan devient inconnu.
        runCatching { AttentionCoordinator.onServiceStopped() }
        batteryReceiver?.let { runCatching { unregisterReceiver(it) } }
        shutdownReceiver?.let { runCatching { unregisterReceiver(it) } }
        networkCallback?.let { cb ->
            runCatching { (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(cb) }
        }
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

    private val recovery = NetworkRecovery()
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private fun registerNetworkCallback() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        // Le VPN local peut rester disponible quand le Wi-Fi et les données sont coupés.
        // Observer uniquement les réseaux d'origine, sans demander à Android de les allumer.
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build()
        val cb = object : ConnectivityManager.NetworkCallback() {
            // Le réseau déjà présent est couvert par la synchro de démarrage.
            private var initial = runCatching { cm.activeNetwork }.getOrNull()
            private val awaitingValidation = mutableMapOf<Network, Long>()

            override fun onAvailable(network: Network) {
                val now = SystemClock.elapsedRealtime()
                if (network != initial) {
                    awaitingValidation[network] = now
                    recovery.available(now)
                }
                initial = null
            }

            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                val now = SystemClock.elapsedRealtime()
                if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                    awaitingValidation.remove(network)?.let { recovery.validated(now, it) }
                } else {
                    // Première validation encore attendue ou perte d'Internet
                    // sans perte du Wi-Fi (box, portail captif).
                    awaitingValidation.putIfAbsent(network, now)
                }
            }

            override fun onLost(network: Network) {
                awaitingValidation.remove(network)
                if (initial == network) initial = null
            }
        }
        if (runCatching { cm.registerNetworkCallback(request, cb) }.isSuccess) networkCallback = cb
    }

    private fun resumeNetwork() {
        val now = SystemClock.elapsedRealtime()
        for (read in recovery.take(now)) {
            if (read == NetworkRecovery.Read.COMMANDS) {
                lastFastPullAt = now
            }
            scope.launch {
                val ok = runCatching {
                    when (read) {
                        NetworkRecovery.Read.FILTER -> LocalDnsVpnService.refreshOnReconnect(retry = recovery.isRetry(read))
                        NetworkRecovery.Read.RULES -> syncRules(full = false)
                        NetworkRecovery.Read.COMMANDS -> executor.processPending()
                    }
                }.getOrDefault(false)
                recovery.finished(read, ok, SystemClock.elapsedRealtime())
            }
        }
    }

    /**
     * Android affiche la notification un instant APRÈS startForeground (0,3 s sur un appareil lent).
     * Un constat pris entre les deux dirait « supervision invisible », serait gardé [VISIBLE_TTL_MS]
     * et ferait sauter le relevé de démarrage, avec une coupure qui n'a pas eu lieu (S15.7, 31/12/2026).
     * Notifications refusées : rien à attendre, le constat « invisible » est le bon.
     */
    private suspend fun awaitNotification() {
        waitUntil(NOTIFICATION_WAIT_MS, NOTIFICATION_STEP_MS) {
            !notificationsAllowed(this) || supervisionVisible(this, fresh = true)
        }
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
            resumeNetwork()
            val now = SystemClock.elapsedRealtime()
            val resumeReport = recovery.takeReport(now)
            if (resumeReport) requestReport(applicationContext, ReportTrigger.Reason.NETWORK_BACK)
            val plan = NetworkCadence.plan(tick, SLOW_EVERY, netJob?.isActive == true, locationJob?.isActive == true)
            val afterRecovery = netJob?.isActive != true && recovery.takeCycle(now)
            if (afterRecovery || (!recovery.blocksRoutine(now) && plan.launchNetwork) || (wakePending.get() && netJob?.isActive != true)) {
                netJob = scope.launch { networkCycle(afterRecovery) }
            }
            // Localisation : relevé périodique (si activé) + diffusion SOS live.
            // Le coordinateur borne lui-même ses cadences.
            if (plan.launchLocation) locationJob = scope.launch { runCatching { location.onTick() } }
            if (plan.localSlowWork) localSlowWork(store)
            if (resumeReport || (plan.localSlowWork && !recovery.blocksRoutine(now))) {
                planReport(store)
            }
            planFastPull()

            // LOT 13a — boucle LOCALE (aucun réseau), chaque seconde : l'appli au
            // premier plan est réévaluée (lecture incrémentale, rien écran éteint).
            // Génération lue AVANT l'évaluation : si l'enfant appuie sur « Appel
            // d'urgence » pendant ce temps, la décision calculée avant l'appui est
            // jetée (l'écran de pause ne repasse pas par-dessus le composeur).
            val gen = manager.generation()
            val res = runCatching { manager.evaluateForeground() }.getOrNull()
            val shown = withContext(Dispatchers.Main) {
                // LOT 19 : message Important en attente (différé pendant un appel ou
                // l'écran d'urgence) et écran « Arrêter la sonnerie » — APRÈS l'écran de
                // pause : jamais posés par-dessus lui (son bouton 112).
                val decided = applyDecision(res, gen)
                runCatching { AttentionCoordinator.tick(this@SupervisionService) }
                decided
            }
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
        // Filet indépendant de la synchronisation réseau, même si la notification a tardé.
        scope.launch { runCatching { FilterWatchdog.tick(this@SupervisionService) } }
        // Constat de visibilité : coupures OBSERVÉES enregistrées puis exclues de
        // la collecte (VisibilityGaps) — la veille du processeur n'en est pas une.
        runCatching { store.observeSupervision(supervisionVisible(this)) }
        // Notifications coupées : la collecte est suspendue (supervisionVisible) ;
        // le parent en est informé (perm_notifications=false, au plus 1×/h),
        // hors du chemin critique de l'overlay.
        if (!allowed) SupervisionSignal.reportNotificationsOffAsync(this, store)
        // LOT 17 (#37) — une autorisation accordée ou retirée (accès à l'utilisation,
        // superposition, notifications, position, administrateur, batterie) part
        // TOUT DE SUITE chez le parent : relevé complet (usage compris quand l'accès
        // à l'utilisation vient d'être accordé), ou état des protections seul si la
        // supervision n'est plus visible. Lectures locales, sans réseau.
        val protections = runCatching { statusCollector.collectProtections() }.getOrNull()
        if (protections != null) {
            if (protections.isDeviceOwner == true) {
                // Android peut déjà connaître l'administrateur avant dpm. La boucle
                // locale couvre une diffusion absente ou reçue avant le changement.
                if (lastProtections?.isDeviceOwner != true) {
                    runCatching { ReinforcedActivation.applyNow(this) }
                }
                val id = SupervisionStore.current.value?.deviceId
                if (id != null && policyCache.setupWindow()?.remaining != 0L) {
                    Unenrollment.ifStillEnrolled(id) {
                        if (policyCache.updateSetupWindow().remaining == 0L) {
                            reinforced.setSystemSettingsLock(ReinforcedActivation.cachedSettingsLock(policyCache))
                        }
                    }
                }
            }
            ReportTrigger.permissionChange(lastProtections, protections)?.let { requestReport(applicationContext, it) }
            lastProtections = protections
        }
    }

    private val statusCollector by lazy { DeviceStatusCollector(this) }
    private var lastProtections: StatusRows.Protections? = null
    private var reportJob: Job? = null
    private val reportPrefs by lazy { ReportPrefs(this) }

    /**
     * LOT 17 — Relevé : demande en attente (événement) d'abord, sinon fréquence
     * choisie par le parent. Coroutine À PART, jamais deux à la fois : un relevé
     * lent (inventaire, réseau) ne retarde ni l'écran de pause, ni les commandes,
     * ni la localisation (SOS en direct).
     */
    private fun planReport(store: SupervisionStore) {
        if (reportJob?.isActive == true || ReportRunner.running) return
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        val now = SystemClock.elapsedRealtime()
        val lastSuccess = ReportRunner.lastSuccessElapsed
        val lastAttempt = ReportRunner.lastAttemptElapsed
        var reason: ReportTrigger.Reason? = null
        val pending = pendingReport.get()
        if (pending != null) {
            when (ReportTrigger.decide(pending, now, lastSuccess, lastAttempt, ReportRunner.eventsInWindow(now, pending))) {
                ReportTrigger.Decision.RUN -> { pendingReport.compareAndSet(pending, null); reason = pending }
                ReportTrigger.Decision.SKIP, ReportTrigger.Decision.REUSE -> pendingReport.compareAndSet(pending, null)
                ReportTrigger.Decision.DEFER -> Unit   // trop tôt après le précédent : il attend
            }
        }
        if (reason == null) {
            // LOT 30 — console d'un parent ouverte : une minute, sinon la fréquence choisie.
            val direct = DirectMode.window.value?.reportsEachMinute(deviceId, now) == true
            val intervalMs = NetworkCadence.effectiveReportIntervalMs(
                NetworkCadence.reportIntervalMs(reportPrefs.intervalMin(deviceId)), direct,
            )
            if (NetworkCadence.reportDue(now, lastSuccess, lastAttempt, intervalMs)) reason = ReportTrigger.Reason.CADENCE
        }
        val chosen = reason ?: return
        if (!store.isEnrolled) return
        reportJob = scope.launch { runCatching { ReportRunner.run(this@SupervisionService, chosen) } }
    }

    private var fastPullJob: Job? = null
    private var lastFastPullAt: Long? = null

    /**
     * LOT 30 — Relève RAPIDE des commandes, en plus du cycle de 15 s : toutes les 2 s
     * tant que le téléphone sonne (« Arrêter la sonnerie »), toutes les 3 s tant qu'un
     * parent est sur « Règles d'accès ». Coroutine À PART, jamais deux à la fois ; elle ne
     * fait QUE relever les commandes (processPending, sous son propre verrou). Elle cesse
     * dès que l'échéance donnée par le serveur est passée.
     */
    private fun planFastPull() {
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        val now = SystemClock.elapsedRealtime()
        val due = NetworkCadence.fastPullDue(
            now, lastFastPullAt,
            running = fastPullJob?.isActive == true,
            ringing = RingController.session.value != null,
            fastCommands = DirectMode.window.value?.fastCommands(deviceId, now) == true,
        )
        if (!due) return
        lastFastPullAt = now
        fastPullJob = scope.launch { runCatching { executor.processPending() } }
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
    private suspend fun networkCycle(afterRecovery: Boolean) {
        val now = SystemClock.elapsedRealtime()
        val wakeRequested = wakePending.getAndSet(false)
        runWithWakeLockRelease(wakeRequested) {
            val due = NetworkCadence.due(now, lastFullSyncAt, lastCommandsAt, NetworkCadence.FULL_SYNC_MS, NetworkCadence.COMMANDS_MS)
            // L'inventaire peut attendre le prochain cycle, sans retenir les messages.
            if (due.fullSync && !afterRecovery) {
                lastFullSyncAt = now
                runCatching { syncRules(full = true) }
                runCatching { location.onSync() }   // réglages + ré-enregistrement geofences
                runCatching { ackLocationCadence() }
            }
            if (due.commands || wakeRequested || afterRecovery) {
                lastCommandsAt = now
                // LOT 18 : mise à jour automatique de l'app (manifeste lu chaque minute au plus,
                // téléchargement et installation hors de ce cycle ; jamais pendant un SOS ou un appel).
                scope.launch { runCatching { AppUpdater.tick(this@SupervisionService) } }
                scope.launch { runCatching { CallConsentSync.tick(this@SupervisionService) } }  // accord sur les appels (LOT 38)
                if (wakeRequested || !afterRecovery || !recovery.commandsCovered(now)) {
                    runCatching { executor.processPending() }
                }
                // Lot B7 : appliquer les réponses aux demandes et les règles AVANT d'afficher
                // le message du parent (supprime le décalage de 12 s entre la réponse et son effet).
                val approved = runCatching { manager.pollRequests(policyClient) }.getOrDefault(false)
                // LOT 17 — règles modifiées par le parent : appliquées en moins de 15 s,
                // écran allumé ou non (signal léger, une petite requête sans contenu).
                val rulesChanged = runCatching { checkSyncHint(now) }.getOrDefault(false)
                if (approved || rulesChanged || wakeRequested || manager.syncDue()) runCatching { syncRules(full = false) }
                runCatching { executor.processMessages() }  // messages parent (LOT 5)
                runCatching { AttentionCoordinator.flushReceipts(this@SupervisionService) }  // « J'ai lu », fin de sonnerie (LOT 19)
                runCatching { manager.shareUsage(policyClient, now, force = rulesChanged) }   // limite commune téléphone + tablette
                if (rulesChanged) {
                    runCatching { location.onSync() }   // réglages de position, zones
                    runCatching { ackLocationCadence() }
                }
            }
        }
    }

    // LOT 17 (revue N5) — cadence de position appliquée, accusée une fois par changement.
    // LOT 21 (relecture du LOT 17) : mémoire rattachée à l'appareil (ré-appairage dans le même service).
    private var lastLocationAck: LocationAckMemo? = null
    private val locationAckClient by lazy { LocationAckClient(SupervisionStore(this)) }

    private suspend fun ackLocationCadence() {
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        val s = LocationRepository(SupervisionStore(this)).cachedSettings() ?: return
        val applied = s.periodicIntervalSec.coerceIn(LocationCoordinator.MIN_PERIODIC_INTERVAL_SEC, 21_600)
        if (!LocationAckMemo.needsAck(lastLocationAck, deviceId, applied)) return
        if (locationAckClient.ack(applied)) lastLocationAck = LocationAckMemo(deviceId, applied)
    }

    // Dernière version des règles vue (null : pas encore lue depuis le démarrage).
    private var lastRulesVersion: Long? = null
    private val syncHintClient by lazy { SyncHintClient(SupervisionStore(this)) }
    private val reportAckClient by lazy { ReportAckClient(SupervisionStore(this)) }
    private val directAckClient by lazy { DirectAckClient(this, SupervisionStore(this)) }

    /**
     * Lit le signal ; mémorise la fréquence des relevés et les échéances du mode direct
     * (LOT 30). Vrai si les règles ont changé.
     */
    private suspend fun checkSyncHint(now: Long): Boolean {
        // Appareil et instant lus AVANT la demande : réponse d'un ancien appairage ignorée,
        // temps restant du mode direct jamais plus long que celui donné par le serveur.
        val deviceId = SupervisionStore.current.value?.deviceId ?: return false
        val askedAt = SystemClock.elapsedRealtime()
        val hint = syncHintClient.fetch(now) ?: return false
        Unenrollment.ifStillEnrolled(deviceId) {
            reportPrefs.setInterval(deviceId, hint.reportIntervalMin)
            DirectMode.update(DirectMode.Window.of(deviceId, hint, askedAt))
        } ?: return false
        // Le serveur connaît le mode direct : l'appli dit, une seule fois, qu'elle aussi.
        if (hint.liveReportMs != null) runCatching { directAckClient.ackOnce(deviceId, BuildConfig.VERSION_CODE) }
        // Revue N2 — accusé de la fréquence APPLIQUÉE (la console n'affiche « appliqué »
        // qu'après lui). Une fois par changement.
        if (reportPrefs.ackedInterval(deviceId) != hint.reportIntervalMin &&
            runCatching { reportAckClient.ack(hint.reportIntervalMin, report = false) }.getOrDefault(false)
        ) {
            Unenrollment.ifStillEnrolled(deviceId) { reportPrefs.setAcked(deviceId, hint.reportIntervalMin) }
        }
        val changed = SyncHint.rulesChanged(lastRulesVersion, hint.rulesVersion)
        lastRulesVersion = hint.rulesVersion
        return changed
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
    private suspend fun syncRules(full: Boolean): Boolean =
        syncMutex.withLock { syncRulesLocked(full) }

    private val childProfile by lazy { ChildProfileStore(this) }

    private suspend fun syncRulesLocked(full: Boolean): Boolean {
        // Enrôlement capturé AVANT le réseau : si un démontage survient pendant la
        // synchro, rien n'est réappliqué ensuite (Unenrollment.ifStillEnrolled).
        val deviceId = SupervisionStore.current.value?.deviceId ?: return false
        val rows = if (full) runCatching { AppInventoryCollector(this).collect() }.getOrNull() else null
        val inventory = rows?.map { it.packageName }?.toSet()?.takeIf { it.isNotEmpty() }
        if (inventory != null) lastInstalled = inventory
        // Hors de la boucle de blocage et du fil des secours.
        val age = runCatching { childProfile.read(deviceId).ageProfile }.getOrNull()
        val fetched = policyClient.fetchRules()
        return Unenrollment.ifStillEnrolled(deviceId) {
            // Le même inventaire pour l'accueil. Aucune date ni nouvelle lecture.
            manager.young = AgeProfile.fromWire(age).simpleHome
            if (rows != null) manager.setApps(rows)
            // LOT 13d (T10) : texte compréhensible dans le dialogue « appli en pause /
            // réglage verrouillé », posé AVANT les suspensions (règles reçues ou cache).
            runCatching { reinforced.applySupportMessages(enrolled = true) }
            // Protections de base maintenues à chaque synchro, y compris hors ligne
            // avec le dernier réglage connu. Les anciennes voies de secours sont levées.
            val settingsLocked = fetched?.ruleSet?.policy?.lockSystemSettings
                ?: ReinforcedActivation.cachedSettingsLock(policyCache)
            runCatching { reinforced.applyBaseProtections(enrolled = true, settingsLocked = settingsLocked) }
            if (fetched != null) {
                // Base des applis connues : seulement d'après un inventaire de CE cycle.
                policyClient.commitToCache(policyCache, fetched, inventory ?: emptySet())
                manager.setRules(fetched.ruleSet)
                manager.applyStaticSuspensions(reinforced, inventory ?: lastInstalled ?: emptySet())
            } else {
                manager.loadFromCache()
            }
            fetched != null
        } ?: false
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
            .setSubText(getString(R.string.amana_supervision))
            .setContentTitle(getString(R.string.supervision_notification_title))
            .setContentText(getString(R.string.supervision_notification_text))
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)            // non balayable
            .setContentIntent(openApp)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            // Affichée IMMÉDIATEMENT (Android 12+ peut différer de 10 s une
            // notification de service) : la supervision se voit dès le démarrage.
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    companion object {
        /**
         * LOT 16 — Moteur de règles du service en cours (même processus que l'interface) :
         * l'accueil y envoie « Demander du temps en plus » et lit l'état de la demande.
         * null quand le service ne tourne pas (la demande est alors dite impossible).
         */
        @Volatile
        var enforcement: EnforcementManager? = null

        private const val CHANNEL_ID = "supervision"
        private const val NOTIF_ID = NotificationIds.SUPERVISION
        private const val EVAL_MS = 1_000L        // écran de pause : évaluation locale ~1 s
        private const val SLOW_EVERY = 3L         // travaux lents (notification, réseau) ~3 s
        // Commandes ~15 s et synchro complète ~5 min : NetworkCadence (jamais soumises
        // à la fréquence des relevés).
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

        /** LOT 17 — relevé demandé sur événement, pris par la boucle (~3 s). */
        private val pendingReport = AtomicReference<ReportTrigger.Reason?>(null)

        /**
         * Demande un relevé immédiat (événement). Service en marche : la boucle le
         * prend au prochain passage (~3 s), bornes de ReportTrigger. Sinon : tâche
         * ponctuelle (rien n'est collecté sans notification visible).
         */
        fun requestReport(context: Context, reason: ReportTrigger.Reason) {
            // Appareil retiré ou jamais appairé : aucune tâche n'est (re)planifiée.
            if (SupervisionStore.current.value == null) return
            if (foregroundActive) {
                pendingReport.updateAndGet { ReportTrigger.merge(it, reason) }
            } else {
                runCatching { MetricsWorker.runNow(context.applicationContext ?: context, reason) }
            }
        }

        @Volatile private var visibleCheckedAt = 0L
        @Volatile private var visibleCached = false
        private const val VISIBLE_TTL_MS = 5_000L
        private const val NOTIFICATION_WAIT_MS = 2_000L
        private const val NOTIFICATION_STEP_MS = 100L

        /** Attend que [ready] soit vrai, au plus [limitMs] ; rend le dernier constat. */
        internal suspend fun waitUntil(limitMs: Long, stepMs: Long, ready: () -> Boolean): Boolean {
            var waited = 0L
            while (!ready()) {
                if (waited >= limitMs) return false
                delay(stepMs)
                waited += stepMs
            }
            return true
        }

        /**
         * La notification de supervision est-elle RÉELLEMENT visible ? Service au
         * premier plan ET notifications autorisées (POST_NOTIFICATIONS, Android 13+)
         * ET canal « supervision » non coupé ET notification présente (non balayée,
         * Android 14+). Invariant de transparence (LOT 12b) : collecte, analyse
         * bien-être, journal DNS et transitions de zones ÉCHOUENT FERMÉ si faux
         * (rien n'est mis en file pour plus tard). Résultat gardé 5 s (appelé par
         * paquet DNS et par notification reçue).
         */
        fun supervisionVisible(context: Context, fresh: Boolean = false): Boolean {
            if (!foregroundActive) return false
            val now = System.currentTimeMillis()
            if (!fresh && now - visibleCheckedAt in 0 until VISIBLE_TTL_MS) return visibleCached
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

        private const val WAKE_LOCK_TIMEOUT_MS = 30_000L
        private const val WAKE_LOCK_TAG = "controleparental:wake_sync"
        private val wakeLockMonitor = Any()
        @Volatile private var wakeLock: PowerManager.WakeLock? = null

        private val wakePending = java.util.concurrent.atomic.AtomicBoolean(false)
        internal var wakeEnrollmentCheck: (Context) -> Boolean = { SupervisionStore(it).isEnrolled }
        internal var startServiceForWake: (Context) -> Boolean = { start(it, FgsPolicy.Origin.APP) }

        internal fun isWakePendingForTest(): Boolean = wakePending.get()
        internal fun consumeWakePendingForTest(): Boolean = wakePending.getAndSet(false)
        internal fun isWakeLockHeldForTest(): Boolean = synchronized(wakeLockMonitor) { wakeLock?.isHeld == true }
        internal fun resetWakePendingForTest() {
            wakePending.set(false)
            releaseWakeLock()
            synchronized(wakeLockMonitor) { wakeLock = null }
            wakeEnrollmentCheck = { SupervisionStore(it).isEnrolled }
            startServiceForWake = { start(it, FgsPolicy.Origin.APP) }
        }

        internal fun acquireWakeLock(context: Context) {
            synchronized(wakeLockMonitor) {
                val app = context.applicationContext ?: context
                val pm = app.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
                val lock = wakeLock ?: pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
                    setReferenceCounted(false)
                    wakeLock = this
                }
                runCatching { lock.acquire(WAKE_LOCK_TIMEOUT_MS) }
            }
        }

        internal fun releaseWakeLock() {
            synchronized(wakeLockMonitor) {
                val lock = wakeLock ?: return
                if (lock.isHeld) runCatching { lock.release() }
            }
        }

        internal suspend inline fun runWithWakeLockRelease(wakeRequested: Boolean, block: () -> Unit) {
            try {
                block()
            } finally {
                if (wakeRequested && !wakePending.get()) releaseWakeLock()
            }
        }

        /** Lot B1 — Réveil silencieux (Web Push) : garde le CPU éveillé (max 30 s) jusqu'à la fin de la relève. */
        fun wakeNow(context: Context) {
            if (!wakeEnrollmentCheck(context)) return
            acquireWakeLock(context)
            wakePending.set(true)
            if (!foregroundActive) {
                val started = runCatching { startServiceForWake(context) }.getOrDefault(false)
                if (!started) {
                    wakePending.set(false)
                    releaseWakeLock()
                    runCatching {
                        SupervisionWatchdog.onStartRefused(context.applicationContext ?: context, FgsPolicy.Origin.APP)
                    }
                }
            }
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
