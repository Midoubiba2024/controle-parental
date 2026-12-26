package fr.controleparental.child.compliance

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.SystemClock
import androidx.core.content.ContextCompat
import fr.controleparental.child.Config
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.data.CallConsent
import fr.controleparental.child.data.CallSharing
import fr.controleparental.child.data.ReportTrigger
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.RingPolicy
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.location.LocationCoordinator
import fr.controleparental.child.location.SosWindow
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.service.Unenrollment
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

/**
 * LOT 38 — Échange avec le serveur sur l'accord des appels (docs/26-APPELS-ACCORD.md §4) : les
 * réponses de l'enfant qui attendent, puis l'état du partage et la demande des parents. Aucun
 * appel n'est lu ici. Sans réseau, ou si le serveur n'a pas encore la fonction, rien ne change
 * et l'échange reprend plus tard, sans erreur à l'écran.
 */
object CallConsentSync {

    private const val EVERY_MS = 60_000L

    private val oneAtATime = Mutex()
    @Volatile private var nextAt = 0L

    /** Partage pour lequel un relevé a déjà été demandé (accord et autorisation réunis). */
    private var started: CallSharing? = null

    /** Rien à accepter dans une application sans la fonction, ni sur une tablette sans téléphone. */
    fun available(context: Context): Boolean =
        Config.featureCallLog && context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)

    /** Boucle réseau du service : un échange par minute au plus. */
    suspend fun tick(context: Context) {
        if (SystemClock.elapsedRealtime() >= nextAt) refresh(context)
    }

    /** Sans attendre la minute : l'enfant vient d'ouvrir l'application ou de répondre. */
    suspend fun refresh(context: Context) {
        if (!available(context)) return
        nextAt = SystemClock.elapsedRealtime() + EVERY_MS
        val store = SupervisionStore(context)
        oneAtATime.withLock {
            exchange(context, store, SupabaseClient(store))
            // Le point de départ des appels se prend au relevé : demandé tout de suite.
            if (justStarted(store.callSharing?.takeIf { canRead(context) })) {
                SupervisionService.requestReport(context, ReportTrigger.Reason.PERMISSION_CHANGED)
            }
        }
    }

    /** Vrai une seule fois par partage : [ready] est celui dont l'accord et l'autorisation sont réunis. */
    internal fun justStarted(ready: CallSharing?): Boolean = (ready != null && ready != started).also { started = ready }

    internal suspend fun exchange(context: Context, store: SupervisionStore, client: SupabaseClient) {
        val device = SupervisionStore.current.value?.deviceId ?: return
        while (true) {
            val answer = store.callConsent?.waiting?.firstOrNull() ?: break
            val args = JSONObject().put("p_device_id", device).put("p_accept", answer.accept)
                .put("p_request_id", answer.requestId).put("p_stops", answer.stops)
                .put("p_version", answer.version).put("p_text_hash", answer.textHash)
            val reply = ask(client, "calls_consent_answer", args) ?: return
            save(context, store, device) { it.recorded(answer, reply.state, reply.result) } ?: return
        }
        val args = JSONObject().put("p_device_id", device).put("p_can_read", canRead(context))
        val reply = ask(client, "calls_consent_sync", args) ?: return
        save(context, store, device) { it.copy(server = reply.state) }
    }

    private class Reply(val state: CallConsent.Server, val result: String)

    /** null = pas de réseau, session refusée, fonction absente ou réponse illisible : plus tard. */
    private suspend fun ask(client: SupabaseClient, name: String, args: JSONObject): Reply? {
        val reply = client.rpcReply(name, args)
        if (!reply.ok) return null
        return runCatching { JSONObject(reply.body).let { Reply(CallConsent.server(it), it.optString("result")) } }.getOrNull()
    }

    /** null = appareil désappairé pendant l'échange : rien n'est écrit ni affiché. */
    private suspend fun save(context: Context, store: SupervisionStore, device: String, change: (CallConsent) -> CallConsent): CallConsent? =
        Unenrollment.ifStillEnrolled(device) { store.changeCallConsent(device, change)?.also { announce(context, store, it) } }

    /** Une seule notification par demande ; elle disparaît avec la demande, ou dès que l'écran l'a montrée. */
    private fun announce(context: Context, store: SupervisionStore, consent: CallConsent) {
        val request = consent.request?.id
        when {
            request == null || request == consent.opened -> CallConsentNotice.clear(context)
            request == consent.notified || busy(context, store) -> Unit
            CallConsentNotice.show(context) -> store.changeCallConsent(consent.device) { it.copy(notified = request) }
        }
    }

    /** SOS, 112 ou appel en cours : rien n'est proposé à l'enfant à ce moment-là. */
    fun busy(context: Context, store: SupervisionStore): Boolean {
        val sos = store.localSos
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        return RingPolicy.callInProgress(audio.mode) || AttentionCoordinator.emergencyBusy(context) || sos != null && SosWindow.isLive(
            sos.id, sos.id, sos.boot, BootClock.bootCount(context),
            sos.startedElapsedMs, BootClock.elapsedMs(), LocationCoordinator.MAX_SOS_LIVE_MS,
        )
    }

    /** L'autorisation d'Android, demandée seulement après l'accord. */
    fun canRead(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED
}
