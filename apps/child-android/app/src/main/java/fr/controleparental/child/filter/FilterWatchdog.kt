package fr.controleparental.child.filter

import android.content.Context
import android.os.SystemClock
import fr.controleparental.child.Config
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.Unenrollment
import java.util.concurrent.atomic.AtomicBoolean

/**
 * LOT 13b — Veille du filtrage quand le tunnel NE TOURNE PAS (coupé par
 * l'enfant, remplacé par un autre VPN, ou jamais activé). Appelée régulièrement
 * par la boucle de supervision ; elle borne elle-même sa cadence.
 *
 *   * l'état « coupé » continue de remonter au parent (battement) ;
 *   * une « demande de réactivation » du parent affiche chez l'enfant la
 *     notification avec le bouton « Réactiver », puis en accuse réception.
 *
 * Elle ne relance JAMAIS le tunnel toute seule après une coupure : Android exige
 * le geste de l'utilisateur (consentement VPN), et une coupure reste signalée.
 * La relance automatique n'a lieu qu'au redémarrage (LocalDnsVpnService.restartIfDesired).
 */
object FilterWatchdog {

    private const val POLL_MS = 30_000L
    private const val HEARTBEAT_MS = 5 * 60_000L

    private val busy = AtomicBoolean(false)
    @Volatile private var lastPoll = 0L
    @Volatile private var lastHeartbeat = 0L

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

        if (lastHeartbeat == 0L || now - lastHeartbeat >= HEARTBEAT_MS) {
            if (client.reportStatus(FilterState.OFF)) lastHeartbeat = now
        }

        val requestedAt = client.reactivationRequestedAt() ?: return
        if (!ReactivationRequest.isNew(requestedAt, cache.lastReactivationHandled)) return
        // Tunnel reparti entre-temps : la demande est sans objet.
        if (LocalDnsVpnService.isRunning) return
        // Jamais après (ou pendant) un démontage : ni notification, ni écriture du cache.
        val shown = Unenrollment.ifStillEnrolled(deviceId) {
            FilterNotifications.showOff(context, askedByParent = true)
            cache.lastReactivationHandled = requestedAt
            true
        }
        if (shown == true) client.ackReactivation()
    }
}
