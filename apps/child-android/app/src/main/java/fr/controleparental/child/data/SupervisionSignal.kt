package fr.controleparental.child.data

import android.content.Context
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray

/**
 * Signaux de TRANSPARENCE vers le parent quand la collecte normale est suspendue
 * (LOT 12b, étendu au LOT 13d) : « notifications coupées », « supervision
 * arrêtée », « administrateur de l'appareil retiré ». Depuis que toute collecte
 * s'arrête sans notification de supervision visible, le relevé device_status
 * complet ne part plus dans ces cas ; on envoie donc une ligne RÉDUITE à l'état
 * des protections (booléens + état du service, sans batterie ni stockage ni
 * contenu — StatusRows.reduced) dans le canal existant. La console affiche la
 * bannière « protections désactivées ».
 *
 * Notifications coupées : au plus une fois par heure après un succès, 5 min après
 * un échec ; jamais deux envois simultanés ; hors du chemin critique de la boucle.
 * Changement d'état (arrêt, reprise, protection retirée) : envoyé tout de suite,
 * l'appelant gérant ses propres rappels (FgsPolicy.shouldReport ; retrait de
 * l'administrateur non reçu : AdminRemovalPolicy, renvoyé par la surveillance).
 */
object SupervisionSignal {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val inFlight = AtomicBoolean(false)
    private val sendLock = Mutex()
    @Volatile private var nextAllowedMs = 0L
    private const val SUCCESS_INTERVAL_MS = 60 * 60_000L
    private const val FAILURE_BACKOFF_MS = 5 * 60_000L

    fun reportNotificationsOffAsync(context: Context, store: SupervisionStore) {
        if (System.currentTimeMillis() < nextAllowedMs) return
        val app = context.applicationContext ?: context
        scope.launch { reportNotificationsOff(app, store) }
    }

    suspend fun reportNotificationsOff(context: Context, store: SupervisionStore) {
        val now = System.currentTimeMillis()
        if (now < nextAllowedMs || !inFlight.compareAndSet(false, true)) return
        // Recul armé AVANT la tentative : une panne ne provoque jamais un envoi par tick.
        nextAllowedMs = now + FAILURE_BACKOFF_MS
        try {
            // Coupées au sens de la supervision : autorisation OU canal « supervision ».
            if (send(context, store, notificationsOff = true, now = now)) nextAllowedMs = now + SUCCESS_INTERVAL_MS
        } finally {
            inFlight.set(false)
        }
    }

    /**
     * LOT 13d — envoie MAINTENANT l'état des protections et de la supervision
     * (ligne réduite). Retourne vrai si le serveur l'a reçue. Sans effet si
     * l'appareil n'est pas enrôlé.
     *
     * [deviceAdminOverride] : valeur de perm_device_admin à envoyer À LA PLACE de
     * celle lue (null = lue). Sert au retrait de l'administrateur : onDisabled est
     * appelé AVANT la désactivation, la lecture dirait encore « actif » (S4,
     * AdminRemovalPolicy).
     */
    suspend fun reportProtections(
        context: Context,
        store: SupervisionStore,
        deviceAdminOverride: Boolean? = null,
    ): Boolean = send(
        context.applicationContext ?: context, store, notificationsOff = false,
        now = System.currentTimeMillis(), deviceAdminOverride = deviceAdminOverride,
    )

    /** Variante sans attente (récepteurs, service). */
    fun reportProtectionsAsync(context: Context, onSent: ((SupervisionStore) -> Unit)? = null) {
        val app = context.applicationContext ?: context
        scope.launch {
            val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return@launch
            if (reportProtections(app, store)) onSent?.invoke(store)
        }
    }

    private suspend fun send(
        context: Context,
        store: SupervisionStore,
        notificationsOff: Boolean,
        now: Long,
        deviceAdminOverride: Boolean? = null,
    ): Boolean =
        sendLock.withLock {
            val e = store.load() ?: return@withLock false
            val collected = runCatching { DeviceStatusCollector(context).collectProtections() }
                .getOrDefault(StatusRows.Protections())
            val protections = if (deviceAdminOverride == null) collected else collected.copy(deviceAdmin = deviceAdminOverride)
            val row = StatusRows.reduced(
                StatusRows.Ids(e.familyId, e.childId, e.deviceId),
                protections,
                Instant.ofEpochMilli(now).toString(),
                notificationsOff = notificationsOff,
            )
            val client = SupabaseClient(store)
            var res = client.upsert(
                "device_status", JSONArray().put(row),
                onConflict = "device_id,captured_at", ignoreDuplicates = true,
            )
            // Serveur sans la migration 0034 : l'état des autorisations part quand même.
            if (res is SupabaseClient.Result.Error && StatusRows.shouldRetryWithoutLot13dColumns(res.code)) {
                res = client.upsert(
                    "device_status", JSONArray().put(StatusRows.withoutLot13dColumns(row)),
                    onConflict = "device_id,captured_at", ignoreDuplicates = true,
                )
            }
            res is SupabaseClient.Result.Ok
        }
}
