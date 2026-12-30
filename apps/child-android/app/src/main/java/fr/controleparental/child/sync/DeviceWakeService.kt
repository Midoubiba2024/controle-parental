package fr.controleparental.child.sync

import android.content.Context
import android.content.pm.PackageManager
import fr.controleparental.child.BuildConfig
import fr.controleparental.child.data.Http
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/**
 * Lot B1 — Réveil silencieux par UnifiedPush avec distributeur FCM embarqué
 * (`embedded-fcm-distributor`, services Google Play, sans compte Firebase ni
 * nouvelle clé). Le connecteur officiel gère les clés RFC 8291 et le
 * déchiffrement ; l'application n'en lit pas le contenu et force simplement
 * une relève immédiate.
 */
class DeviceWakeService : PushService() {
    override fun onMessage(message: PushMessage, instance: String) {
        SupervisionService.wakeNow(this)
    }

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        val keys = endpoint.pubKeySet
        if (keys == null) {
            DeviceWakeClient.recordFailure(this, DeviceWakeClient.UnavailableReason.INTERNAL_ERROR)
            return
        }
        scope.launch {
            DeviceWakeClient.registerEndpoint(this@DeviceWakeService, endpoint.url, keys.pubKey, keys.auth)
        }
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) {
        DeviceWakeClient.recordFailure(this, DeviceWakeClient.mapFailedReason(reason))
    }

    override fun onUnregistered(instance: String) {
        scope.launch { DeviceWakeClient.unregister(this@DeviceWakeService, notifyDistributor = false) }
    }

    companion object {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}

object DeviceWakeClient {
    private const val PREFS = "device_wake_push"
    private const val KEY_REGISTERED_ENDPOINT = "registered_endpoint"
    private const val KEY_STATE = "wake_state"
    private const val KEY_REASON = "wake_reason"
    private const val GMS_PACKAGE = "com.google.android.gms"

    enum class UnavailableReason(val code: String) {
        SERVER_NOT_READY("server_not_ready"),
        NO_GOOGLE_PLAY_SERVICES("no_google_play_services"),
        NO_DISTRIBUTOR("no_distributor"),
        ENDPOINT_REJECTED("endpoint_rejected"),
        NETWORK("network"),
        VAPID_REQUIRED("vapid_required"),
        ACTION_REQUIRED("action_required"),
        INTERNAL_ERROR("internal_error");

        companion object {
            fun fromCode(v: String?): UnavailableReason =
                entries.firstOrNull { it.code == v } ?: INTERNAL_ERROR
        }
    }

    sealed interface WakeStatus {
        data object Active : WakeStatus
        data object Pending : WakeStatus
        data class Unavailable(val reason: UnavailableReason) : WakeStatus
    }

    /** État courant du réveil instantané, affiché dans « Appareil ». Le relevé normal reste toujours en secours. */
    fun status(context: Context): WakeStatus {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return when (prefs.getString(KEY_STATE, null)) {
            "active" -> if (!prefs.getString(KEY_REGISTERED_ENDPOINT, null).isNullOrBlank()) WakeStatus.Active else WakeStatus.Pending
            "unavailable" -> WakeStatus.Unavailable(UnavailableReason.fromCode(prefs.getString(KEY_REASON, null)))
            else -> WakeStatus.Pending
        }
    }

    fun mapFailedReason(reason: FailedReason): UnavailableReason = when (reason) {
        FailedReason.NETWORK -> UnavailableReason.NETWORK
        FailedReason.VAPID_REQUIRED -> UnavailableReason.VAPID_REQUIRED
        FailedReason.ACTION_REQUIRED -> UnavailableReason.ACTION_REQUIRED
        FailedReason.INTERNAL_ERROR -> UnavailableReason.INTERNAL_ERROR
    }

    fun recordFailure(context: Context, reason: UnavailableReason) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_STATE, "unavailable")
            .putString(KEY_REASON, reason.code)
            .remove(KEY_REGISTERED_ENDPOINT)
            .apply()
    }

    internal fun recordActive(context: Context, endpoint: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_STATE, "active")
            .putString(KEY_REGISTERED_ENDPOINT, endpoint)
            .remove(KEY_REASON)
            .apply()
    }

    private fun hasGooglePlayServices(context: Context): Boolean = runCatching {
        val info = context.packageManager.getApplicationInfo(GMS_PACKAGE, 0)
        info.enabled
    }.getOrDefault(false)

    /**
     * Demande la clé publique VAPID au serveur puis enregistre le téléphone auprès du
     * distributeur FCM embarqué (ou du distributeur déjà reconnu). Fonctionne depuis
     * l'application, après appairage, au démarrage du service et après une mise à jour.
     */
    suspend fun register(context: Context): Boolean {
        val app = context.applicationContext ?: context
        val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return false
        val e = store.load() ?: return false
        val client = SupabaseClient(store, Http.syncClient)
        val result = client.rpc("device_push_vapid_key", JSONObject().put("p_device_id", e.deviceId))
        val body = (result as? SupabaseClient.GetResult.Ok)?.body
        if (body == null) {
            if (status(app) !is WakeStatus.Active) recordFailure(app, UnavailableReason.NETWORK)
            return false
        }
        val json = runCatching { JSONObject(body) }.getOrNull()
        val vapid = json?.takeIf { it.optBoolean("ready") }
            ?.optString("vapid_public_key")
            ?.takeIf { it.isNotBlank() }
        if (vapid == null) {
            recordFailure(app, UnavailableReason.SERVER_NOT_READY)
            return false
        }

        return registerWithVapid(app, vapid)
    }

    /**
     * Choisit le distributeur UnifiedPush : le distributeur FCM embarqué passe EN PREMIER dès que
     * les services Google Play sont disponibles, avant tout distributeur externe précédemment
     * mémorisé (dont l'adresse pourrait être refusée par le serveur, ex. ntfy.sh).
     */
    internal fun chooseDistributor(
        appPackage: String,
        distributors: List<String>,
        existing: String?,
        gmsAvailable: Boolean,
    ): String? {
        val embeddedAvailable = appPackage in distributors && gmsAvailable
        return when {
            embeddedAvailable -> appPackage
            existing != null && existing in distributors && existing != appPackage -> existing
            distributors.any { it != appPackage } -> distributors.first { it != appPackage }
            else -> null
        }
    }

    /** Distingue un refus d'adresse par le serveur (4xx) d'une panne réseau ou serveur (0 / 5xx). */
    internal fun classifyRegisterError(errorCode: String): UnavailableReason {
        val lower = errorCode.lowercase()
        if ("endpoint_not_allowed" in lower || "invalid_endpoint" in lower || "invalid_push" in lower) {
            return UnavailableReason.ENDPOINT_REJECTED
        }
        val status = Regex("http_(\\d+)").find(lower)?.groupValues?.get(1)?.toIntOrNull()
        if (status != null && status in 400..499 && status != 401 && status != 408 && status != 429) {
            return UnavailableReason.ENDPOINT_REJECTED
        }
        return UnavailableReason.NETWORK
    }

    internal suspend fun registerWithVapid(app: Context, vapid: String): Boolean {
        return withContext(Dispatchers.Main.immediate) {
            val existing = UnifiedPush.getAckDistributor(app) ?: UnifiedPush.getSavedDistributor(app)
            val distributors = runCatching { UnifiedPush.getDistributors(app) }.getOrDefault(emptyList())
            val gms = hasGooglePlayServices(app)
            val chosen = chooseDistributor(app.packageName, distributors, existing, gms)
            if (chosen == null) {
                recordFailure(
                    app,
                    if (!gms) UnavailableReason.NO_GOOGLE_PLAY_SERVICES else UnavailableReason.NO_DISTRIBUTOR,
                )
                return@withContext false
            }
            runCatching {
                UnifiedPush.saveDistributor(app, chosen)
                UnifiedPush.register(app, vapid = vapid)
            }.onFailure {
                recordFailure(app, UnavailableReason.INTERNAL_ERROR)
            }.isSuccess
        }
    }

    suspend fun registerEndpoint(context: Context, endpoint: String, p256dh: String, auth: String): Boolean {
        val app = context.applicationContext ?: context
        val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return false
        val e = store.load() ?: return false
        val client = SupabaseClient(store, Http.syncClient)
        val args = JSONObject()
            .put("p_device_id", e.deviceId)
            .put("p_endpoint", endpoint)
            .put("p_p256dh", p256dh)
            .put("p_auth", auth)
        return when (val res = client.rpc("device_push_register", args)) {
            is SupabaseClient.GetResult.Ok -> {
                recordActive(app, endpoint)
                true
            }
            is SupabaseClient.GetResult.Error -> {
                recordFailure(app, classifyRegisterError(res.code))
                false
            }
        }
    }

    suspend fun unregister(
        context: Context,
        notifyDistributor: Boolean = true,
        previousEnrollment: SupervisionStore.Enrollment? = null,
    ) {
        val app = context.applicationContext ?: context
        if (notifyDistributor) runCatching { UnifiedPush.unregister(app) }
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val store = runCatching { SupervisionStore(app) }.getOrNull()
        val live = store?.load()
        if (store != null && live != null) {
            runCatching {
                SupabaseClient(store, Http.syncClient).rpc(
                    "device_push_unregister",
                    JSONObject().put("p_device_id", live.deviceId),
                )
            }
        } else if (previousEnrollment != null && previousEnrollment.accessToken.isNotBlank()) {
            // C15 : lors d'un désappairage, SupervisionStore a déjà vidé les préférences.
            // On notifie le serveur en best-effort avec le jeton capturé juste avant (en complément du trigger serveur).
            withContext(Dispatchers.IO) {
                runCatching {
                    val body = JSONObject().put("p_device_id", previousEnrollment.deviceId).toString()
                        .toRequestBody("application/json; charset=utf-8".toMediaType())
                    val req = Request.Builder()
                        .url("${BuildConfig.SUPABASE_URL.trimEnd('/')}/rest/v1/rpc/device_push_unregister")
                        .header("apikey", BuildConfig.SUPABASE_ANON_KEY)
                        .header("Authorization", "Bearer ${previousEnrollment.accessToken}")
                        .post(body)
                        .build()
                    Http.syncClient.newCall(req).execute().close()
                }
            }
        }
        prefs.edit().clear().apply()
    }
}
