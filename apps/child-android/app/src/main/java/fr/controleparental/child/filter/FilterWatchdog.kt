package fr.controleparental.child.filter

import android.content.Context
import android.os.SystemClock
import fr.controleparental.child.Config
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.service.Unenrollment
import java.util.concurrent.atomic.AtomicBoolean

/**
 * LOT 13b — Veille du filtrage quand le tunnel NE TOURNE PAS (coupé,
 * remplacé par un autre VPN, suspendu à cause du DNS privé, ou jamais
 * activé). Lancée par la boucle de supervision dans sa PROPRE coroutine (jamais
 * sur le chemin de l'écran de pause) ; elle borne elle-même sa cadence et ne se
 * chevauche jamais. Les décisions sont pures : [WatchdogPolicy].
 *
 *   * l'état réel (coupé, suspendu, autre VPN, en pause) remonte au parent ;
 *   * suspendu pour DNS privé : dès que le réglage est retiré, le tunnel repart
 *     (sans geste si le consentement VPN existe encore ; sinon « Réactiver ») ;
 *   * JAMAIS d'appel à VpnService.prepare() ni de démarrage du tunnel quand un
 *     autre VPN est actif : Android le remplacerait sans aucun geste de l'enfant ;
 *   * une « demande de réactivation » du parent affiche chez l'enfant la
 *     notification « Réactiver » ; l'accusé n'est envoyé que si Android a
 *     RÉELLEMENT pu l'afficher (sinon le parent apprend que les alertes sont coupées).
 *
 * Elle ne relance JAMAIS le tunnel toute seule après une révocation :
 * Android exige son geste, et une coupure reste signalée.
 *
 * LOT 23 — Quand le service de filtrage est EN VIE (tunnel en service, ou suspendu
 * faute d'amont), c'est sa propre veille de vivacité qui surveille le tunnel
 * (TunnelHealthPolicy). Cette veille-ci vérifie seulement que la sienne passe encore :
 * sinon elle la fait relancer ([WatchdogPolicy.shouldHealMonitor]).
 */
object FilterWatchdog {

    private const val POLL_MS = ResumeAttempts.RETRY_MS
    private const val HEARTBEAT_MS = 5 * 60_000L

    private val busy = AtomicBoolean(false)
    @Volatile private var lastHeal = 0L
    internal val attempts = ResumeAttempts()
    @Volatile private var lastPoll = 0L
    @Volatile private var lastHeartbeat = 0L
    @Volatile private var lastReported: Triple<String, FilterReason, Boolean>? = null

    // Une seule fois par processus, même si Android lance le VPN avant le premier tour.
    private var startup: FilterReason? = FilterReason.RESTART

    @Synchronized fun afterRestart(update: Boolean) {
        if (update && startup != null) startup = FilterReason.UPDATE
    }

    @Synchronized internal fun onTunnelRunning() {
        startup = null
        attempts.onTunnelRunning()
    }

    @Synchronized internal fun recordRestart(context: Context, device: String, cache: FilterCache) {
        val reason = startup ?: return
        if (cache.loadReports(device).reason == FilterReason.ACTIVE &&
            !FilterReports.observe(context, device, FilterState.OFF, reason)) return
        startup = null
    }

    suspend fun tick(context: Context) {
        if (!Config.featureNetworkFilter) return
        if (LocalDnsVpnService.isActive) {
            lastReported = null
            // Le service se surveille lui-même ; on vérifie seulement que sa veille passe encore.
            val t = SystemClock.elapsedRealtime()
            if (WatchdogPolicy.shouldHealMonitor(t, LocalDnsVpnService.lastMonitorTickAt, lastHeal)) {
                lastHeal = t
                LocalDnsVpnService.heal(context.applicationContext)
            }
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (!busy.compareAndSet(false, true)) return
        try {
            if (lastPoll != 0L && now - lastPoll < POLL_MS) return
            if (!SupervisionService.supervisionVisible(context, fresh = true)) return
            lastPoll = now
            run(context.applicationContext, now)
        } finally {
            busy.set(false)
        }
    }

    private suspend fun run(context: Context, now: Long) {
        val store = SupervisionStore(context)
        val deviceId = store.load()?.deviceId ?: return
        val client = FilterClient(store)
        val cache = FilterCache(context)
        val desired = store.filterDesired
        // Sans tunnel, sa synchronisation ne peut plus constater la fin d’une pause.
        val paused = client.fromCache(cache)?.policy?.enabled == false &&
            (!desired || client.syncAndCache(cache)?.policy?.enabled != true)
        val bypass = PrivateDnsProbe.detect(context)
        // Un autre VPN n'est cherché que si notre filtrage est voulu : sinon il n'y a
        // rien à signaler (et rien à reprendre).
        val otherVpn = desired && PrivateDnsProbe.otherVpnActive(context)

        if (LocalDnsVpnService.isActive) return
        when (WatchdogPolicy.restart(
            SupervisionStore.current.value?.deviceId == deviceId, SupervisionService.supervisionVisible(context, fresh = true),
            desired, LocalDnsVpnService.isActive, cache.revoked, paused, bypass, otherVpn, attempts.countFor(deviceId),
        )) {
            WatchdogPolicy.Resume.NONE -> Unit
            WatchdogPolicy.Resume.CLEAR -> if (cache.suspendedPrivateDns) {
                Unenrollment.ifStillEnrolled(deviceId) { cache.suspendedPrivateDns = false }
            }
            WatchdogPolicy.Resume.TRY_SILENT -> {
                recordRestart(context, deviceId, cache)
                if (LocalDnsVpnService.restartIfDesired(context, deviceId, now)) return
                if (attempts.countFor(deviceId) >= WatchdogPolicy.MAX_SILENT_ATTEMPTS)
                    askChild(context, deviceId, cache, paused, otherVpn = false)
            }
            WatchdogPolicy.Resume.ASK_CHILD -> askChild(context, deviceId, cache, paused, otherVpn = false)
            WatchdogPolicy.Resume.ASK_CHILD_OTHER_VPN -> if (lastReported?.let { it.first == deviceId && it.second == FilterReason.OTHER } != true) {
                askChild(context, deviceId, cache, paused, otherVpn = true)
            }
        }

        val state = FilterState.of(
            running = false, paused = paused, bypass = bypass,
            suspendedForPrivateDns = desired && bypass != null, otherVpn = otherVpn, desired = desired,
        )
        val canAlert = FilterNotifications.canAlert(context)
        // Ne pas redater une révocation au battement suivant. Le serveur conserve
        // le motif déjà observé (révocation, redémarrage ou mise à jour).
        val reason = if (paused) FilterReason.PAUSE else FilterReason.of(state)
        val snapshot = Triple(deviceId, reason, canAlert)
        if (snapshot != lastReported || lastHeartbeat == 0L || now - lastHeartbeat >= HEARTBEAT_MS) {
            if (!LocalDnsVpnService.isActive && FilterReports.observe(context, deviceId, state, reason)) {
                lastHeartbeat = now
                lastReported = snapshot
            }
        }

        // --- Demande de réactivation du parent ---------------------------------
        val requestedAt = client.reactivationRequestedAt()
        when (
            WatchdogPolicy.reactivation(
                requestedAt, cache.lastReactivationHandled, cache.reactivationAckPending,
                LocalDnsVpnService.isRunning, paused, canAlert,
            )
        ) {
            WatchdogPolicy.Reactivation.NONE, WatchdogPolicy.Reactivation.CANNOT_ALERT -> Unit
            WatchdogPolicy.Reactivation.RETRY_ACK -> if (client.ackReactivation()) cache.reactivationAckPending = null
            WatchdogPolicy.Reactivation.SHOW -> {
                // Jamais après (ou pendant) un démontage : ni notification, ni écriture du cache.
                val shown = Unenrollment.ifStillEnrolled(deviceId) {
                    val ok = FilterNotifications.showOff(context, askedByParent = true, otherVpn = otherVpn)
                    if (ok) cache.lastReactivationHandled = requestedAt
                    ok
                }
                if (shown == true && !client.ackReactivation()) cache.reactivationAckPending = requestedAt
            }
        }
    }

    /** Deux refus ou un autre VPN : proposer « Réactiver » sans remplacer ce VPN. */
    private suspend fun askChild(context: Context, deviceId: String, cache: FilterCache, paused: Boolean, otherVpn: Boolean) {
        Unenrollment.ifStillEnrolled(deviceId) {
            if (LocalDnsVpnService.isActive) return@ifStillEnrolled
            cache.suspendedPrivateDns = false
            // Un autre VPN peut disparaître seul. Seul un refus durable impose un geste.
            if (!otherVpn) cache.revoked = true
            if (!paused) FilterNotifications.showOff(context, askedByParent = false, otherVpn = otherVpn)
        }
    }
}
