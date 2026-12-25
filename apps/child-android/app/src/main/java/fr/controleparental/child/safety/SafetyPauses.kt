package fr.controleparental.child.safety

import android.content.Context
import fr.controleparental.child.data.Http
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.Unenrollment
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.sync.Mutex
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 36 — Branche le bouton de pause ([SafetyPauseController]) sur le serveur et sur ce téléphone.
 *
 * Tout vit au niveau du PROCESSUS : quitter l'écran, tourner le téléphone ou perdre l'écouteur de
 * notifications n'interrompt pas un envoi. Les écritures de la pause et l'état de l'analyse envoyé
 * aux parents ne passent que par ici, dans une seule file : c'est ce qui évite la fausse alerte
 * « protection coupée » (voir [SafetyPauseController]).
 */
object SafetyPauses {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val line = Mutex()

    /** Dernier appairage demandé et son bouton. */
    private var current: Pair<String, SafetyPauseController>? = null

    /**
     * Bouton de l'appairage [deviceId] : le même d'un affichage de l'écran à l'autre (« Envoi… » et
     * l'échec restent vrais après une rotation), un neuf à chaque nouvel appairage.
     */
    @Synchronized
    fun of(context: Context, deviceId: String): SafetyPauseController {
        current?.let { (device, controller) -> if (device == deviceId) return controller }
        val app = context.applicationContext ?: context
        val controller = SafetyPauseController(PauseServer(app, deviceId), PausePhone(app, deviceId), scope, line)
        current = deviceId to controller
        return controller
    }

    /** Écouteur de notifications connecté, ou déconnecté ([stopped]) : le dit aux parents. */
    fun reportStatus(context: Context, stopped: Boolean = false) {
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        of(context, deviceId).reportStatus(stopped)
    }
}

/** Tables `privacy_pauses` et `safety_status`, sous la session de l'appareil [deviceId] et d'aucun autre. */
private class PauseServer(context: Context, private val deviceId: String) : SafetyPauseController.Server {

    // Stockage chiffré ouvert au premier envoi seulement, hors du fil de l'écran.
    private val store by lazy { SupervisionStore(context) }

    // Délai court (15 s au lieu de 60) : l'enfant attend la réponse devant son écran.
    private val client by lazy { SupabaseClient(store, Http.syncClient) }

    private fun enrollment(): SupervisionStore.Enrollment? = store.load()?.takeIf { it.deviceId == deviceId }

    private fun row(e: SupervisionStore.Enrollment): JSONObject =
        JSONObject().put("family_id", e.familyId).put("child_id", e.childId).put("device_id", e.deviceId)

    /** K8 — la pause n'est PAS silencieuse : les parents la voient. */
    override suspend fun openPause(): String? {
        val e = enrollment() ?: return NOT_ENROLLED
        return client.upsert("privacy_pauses", JSONArray().put(row(e))).error()
    }

    override suspend fun closePauses(endedAt: Instant): String? {
        val e = enrollment() ?: return NOT_ENROLLED
        val end = JSONObject().put("ended_at", endedAt.toString())
        return client.patch("privacy_pauses", SafetyPauseController.openPausesOf(e.childId), end).error()
    }

    override suspend fun openPausesSince(): List<String>? {
        val e = enrollment() ?: return null
        val query = SafetyPauseController.openPausesOf(e.childId) + "&select=id,started_at"
        val reply = client.get("privacy_pauses", query) as? SupabaseClient.GetResult.Ok ?: return null
        return runCatching {
            val rows = JSONArray(reply.body)
            List(rows.length()) { rows.getJSONObject(it).getString("started_at") }
        }.getOrNull()
    }

    /** Transparence : le parent voit si l'analyse tourne ou non. */
    override suspend fun reportStatus(active: Boolean) {
        val e = enrollment() ?: return
        val status = row(e)
            .put("analysis_active", active)
            .put(if (active) "last_active_at" else "last_revoked_at", Instant.now().toString())
        client.upsert("safety_status", JSONArray().put(status), onConflict = "device_id")
    }

    private fun SupabaseClient.Result.error(): String? = (this as? SupabaseClient.Result.Error)?.code

    private companion object {
        const val NOT_ENROLLED = "not_enrolled"
    }
}

private class PausePhone(private val context: Context, private val deviceId: String) : SafetyPauseController.Phone {

    private val cache by lazy { SafetyCache(context) }

    override fun now(): Instant = Instant.now()

    /** Rien n'est écrit si l'appairage a changé pendant l'envoi (même verrou que le démontage). */
    override suspend fun savePause(active: Boolean) {
        Unenrollment.ifStillEnrolled(deviceId) { cache.pauseActive = active }
    }

    override fun analysisActive(): Boolean =
        cache.toConfig().active && SafetyNotificationListener.isEnabled(context) && !PrivacyPauseState.isActive(cache.pauseActive)
}
