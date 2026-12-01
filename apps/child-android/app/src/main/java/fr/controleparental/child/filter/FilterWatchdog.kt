package fr.controleparental.child.filter

import android.content.Context
import android.os.SystemClock
import fr.controleparental.child.Config
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.Unenrollment
import java.util.concurrent.atomic.AtomicBoolean

/**
 * LOT 13b — Veille du filtrage quand le tunnel NE TOURNE PAS (coupé par
 * l'enfant, remplacé par un autre VPN, suspendu à cause du DNS privé, ou jamais
 * activé). Lancée par la boucle de supervision dans sa PROPRE coroutine (jamais
 * sur le chemin de l'écran de pause) ; elle borne elle-même sa cadence et ne se
 * chevauche jamais.
 *
 *   * l'état réel (coupé, suspendu, autre VPN, en pause) remonte au parent ;
 *   * suspendu pour DNS privé : dès que le réglage est retiré, le tunnel repart
 *     (sans geste si le consentement VPN existe encore ; sinon « Réactiver ») ;
 *   * une « demande de réactivation » du parent affiche chez l'enfant la
 *     notification « Réactiver » ; l'accusé n'est envoyé que si Android a
 *     RÉELLEMENT pu l'afficher (sinon le parent apprend que les notifications
 *     sont coupées).
 *
 * Elle ne relance JAMAIS le tunnel toute seule après une coupure par l'enfant :
 * Android exige son geste, et une coupure reste signalée.
 */
object FilterWatchdog {

    private const val POLL_MS = 30_000L
    private const val HEARTBEAT_MS = 5 * 60_000L
    private const val MAX_RESUME_ATTEMPTS = 2

    private val busy = AtomicBoolean(false)
    @Volatile private var lastPoll = 0L
    @Volatile private var lastHeartbeat = 0L
    @Volatile private var lastReported: Pair<FilterState, Boolean>? = null
    @Volatile private var resumeAttempts = 0

    suspend fun tick(context: Context) {
        if (!Config.featureNetworkFilter || LocalDnsVpnService.isRunning) return
        val now = SystemClock.elapsedRealtime()
        if (lastPoll != 0L && now - lastPoll < POLL_MS) return
        if (!busy.compareAndSet(false, true)) return
        try {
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
        val paused = client.fromCache(cache)?.policy?.enabled == false
        val bypass = PrivateDnsProbe.detect(context)

        // --- Suspendu pour DNS privé : reprise dès que le réglage est retiré ------
        if (cache.suspendedPrivateDns) {
            if (!store.filterDesired) {
                cache.suspendedPrivateDns = false
            } else if (bypass == null) {
                if (resumeAttempts < MAX_RESUME_ATTEMPTS && LocalDnsVpnService.hasConsent(context)) {
                    resumeAttempts++
                    if (LocalDnsVpnService.start(context)) return
                }
                // Impossible de relancer sans l'enfant (pas de consentement, ou Android
                // refuse un démarrage depuis l'arrière-plan) : on le lui demande.
                resumeAttempts = 0
                cache.suspendedPrivateDns = false
                cache.revoked = true
                if (!paused) FilterNotifications.showOff(context, askedByParent = false)
            }
        } else {
            resumeAttempts = 0
        }

        val otherVpn = PrivateDnsProbe.otherVpnActive(context)
        val state = FilterState.of(
            running = false, paused = paused, bypass = bypass,
            suspendedForPrivateDns = cache.suspendedPrivateDns, otherVpn = otherVpn,
        )
        val canAlert = FilterNotifications.canAlert(context)
        val snapshot = state to canAlert
        if (snapshot != lastReported || lastHeartbeat == 0L || now - lastHeartbeat >= HEARTBEAT_MS) {
            if (client.reportStatus(state, notificationsBlocked = !canAlert)) {
                lastHeartbeat = now
                lastReported = snapshot
            }
        }

        // --- Demande de réactivation du parent ---------------------------------
        val requestedAt = client.reactivationRequestedAt() ?: return
        // Notification déjà affichée mais accusé perdu (réseau) : on le renvoie seul.
        if (cache.reactivationAckPending == requestedAt) {
            if (client.ackReactivation()) cache.reactivationAckPending = null
            return
        }
        if (!ReactivationRequest.isNew(requestedAt, cache.lastReactivationHandled)) return
        // Tunnel reparti entre-temps, ou filtrage en pause : la demande est sans objet.
        if (LocalDnsVpnService.isRunning || paused) return
        // Notifications coupées : rien ne peut s'afficher. Pas d'accusé ; le parent
        // le voit (notifications_blocked) et la demande sera montrée dès que possible.
        if (!canAlert) return
        // Jamais après (ou pendant) un démontage : ni notification, ni écriture du cache.
        val shown = Unenrollment.ifStillEnrolled(deviceId) {
            val ok = FilterNotifications.showOff(context, askedByParent = true)
            if (ok) cache.lastReactivationHandled = requestedAt
            ok
        }
        if (shown == true && !client.ackReactivation()) cache.reactivationAckPending = requestedAt
    }
}
