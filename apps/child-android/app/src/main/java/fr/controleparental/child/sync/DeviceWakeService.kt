package fr.controleparental.child.sync

import android.content.Context
import android.content.ContextWrapper
import fr.controleparental.child.data.Http
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/**
 * Lot B1 — Réveil par UnifiedPush. Le connecteur officiel choisit le distributeur,
 * génère les clés RFC 8291 et déchiffre le signal ; l'application n'en lit pas le contenu.
 */
class DeviceWakeService : PushService() {
    override fun onMessage(message: PushMessage, instance: String) {
        if (!SupervisionStore(this).isEnrolled) return
        SupervisionService.wakeNow(this)
    }

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        val keys = endpoint.pubKeySet ?: return
        scope.launch {
            DeviceWakeClient.registerEndpoint(this@DeviceWakeService, endpoint.url, keys.pubKey, keys.auth)
        }
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) = Unit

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

    /** Demande la clé VAPID au serveur, puis l'enregistrement au distributeur choisi par l'utilisateur. */
    suspend fun register(context: Context): Boolean {
        val store = runCatching { SupervisionStore(context) }.getOrNull() ?: return false
        val e = store.load() ?: return false
        val client = SupabaseClient(store, Http.syncClient)
        val result = client.rpc("device_push_vapid_key", JSONObject().put("p_device_id", e.deviceId))
        val body = (result as? SupabaseClient.GetResult.Ok)?.body ?: return false
        val json = runCatching { JSONObject(body) }.getOrNull() ?: return false
        if (!json.optBoolean("ready")) return false
        val vapid = json.optString("vapid_public_key").takeIf { it.isNotBlank() } ?: return false

        return withContext(Dispatchers.Main) {
            val activity = context.findActivity()
            if (activity == null) {
                if (UnifiedPush.getAckDistributor(context) == null) return@withContext false
                runCatching { UnifiedPush.register(context, vapid = vapid) }.isSuccess
            } else {
                UnifiedPush.tryUseCurrentOrDefaultDistributor(activity) { success ->
                    if (success) runCatching { UnifiedPush.register(activity, vapid = vapid) }
                }
                true
            }
        }
    }

    suspend fun registerEndpoint(context: Context, endpoint: String, p256dh: String, auth: String): Boolean {
        val store = runCatching { SupervisionStore(context) }.getOrNull() ?: return false
        val e = store.load() ?: return false
        val client = SupabaseClient(store, Http.syncClient)
        val args = JSONObject()
            .put("p_device_id", e.deviceId)
            .put("p_endpoint", endpoint)
            .put("p_p256dh", p256dh)
            .put("p_auth", auth)
        val ok = client.rpc("device_push_register", args) is SupabaseClient.GetResult.Ok
        if (ok) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(KEY_REGISTERED_ENDPOINT, endpoint).apply()
        }
        return ok
    }

    suspend fun unregister(context: Context, notifyDistributor: Boolean = true) {
        if (notifyDistributor) runCatching { UnifiedPush.unregister(context) }
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val store = runCatching { SupervisionStore(context) }.getOrNull()
        val e = store?.load()
        if (store != null && e != null) {
            runCatching {
                SupabaseClient(store, Http.syncClient).rpc(
                    "device_push_unregister",
                    JSONObject().put("p_device_id", e.deviceId),
                )
            }
        }
        prefs.edit().clear().apply()
    }
}

private tailrec fun Context.findActivity(): android.app.Activity? = when (this) {
    is android.app.Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
