package fr.controleparental.child.data

import android.content.Context
import android.os.SystemClock
import fr.controleparental.child.enforce.NetworkCadence
import org.json.JSONObject

/**
 * LOT 17 — Signal léger relu à CHAQUE relève des commandes (~15 s, écran allumé ou
 * non) : version des règles de l'enfant (incrémentée par le serveur à chaque
 * modification par le parent) et fréquence des relevés. Une version qui change
 * déclenche aussitôt une synchro des règles et des réglages de position : règles
 * appliquées en moins de 15 s. Aucun contenu.
 *
 * LOT 30 — il porte aussi le temps restant du mode direct (console du parent ouverte) :
 * [DirectMode].
 */
object SyncHint {

    data class Hint(
        val rulesVersion: Long,
        /** Fréquence CHOISIE par le parent (minutes) : la même, console ouverte ou non. */
        val reportIntervalMin: Int,
        /**
         * LOT 30 — temps restant du relevé chaque minute (ms) : la console d'un parent est
         * ouverte sur cet enfant. 0 = aucune console ouverte ; null = serveur qui ne connaît
         * pas encore le mode direct (migration 0092 absente).
         */
        val liveReportMs: Long? = null,
        /** LOT 30 — temps restant de la relève rapide des commandes (ms) ; 0 = relève normale. */
        val fastCommandsMs: Long = 0L,
    )

    /**
     * Réponse de la RPC `device_sync_hint` ; null si illisible. Fréquence bornée 1..240,
     * temps restants bornés par [DirectMode.boundedMs].
     */
    fun parse(body: String): Hint? {
        val o = runCatching { JSONObject(body) }.getOrNull() ?: return null
        if (!o.has("rules_version") || !o.has("report_interval_min")) return null
        val version = o.optLong("rules_version", -1L).takeIf { it >= 0 } ?: return null
        val minutes = o.optInt("report_interval_min", NetworkCadence.REPORT_DEFAULT_MINUTES)
            .coerceIn(NetworkCadence.REPORT_MIN_MINUTES, NetworkCadence.REPORT_MAX_MINUTES)
        return Hint(
            version, minutes,
            liveReportMs = if (o.has("live_report_ms")) DirectMode.boundedMs(o.optLong("live_report_ms", 0L)) else null,
            fastCommandsMs = DirectMode.boundedMs(o.optLong("fast_commands_ms", 0L)),
        )
    }

    /** Resynchroniser ? Jamais à la première lecture (le démarrage synchronise déjà tout). */
    fun rulesChanged(previous: Long?, current: Long): Boolean = previous != null && previous != current

    /** Serveur sans la migration 0058 (RPC absente) : on ne redemande qu'après ce délai. */
    const val MISSING_RPC_BACKOFF_MS = 10 * 60_000L

    fun rpcMissing(errorCode: String): Boolean = errorCode == "http_404" || errorCode.startsWith("http_404:")
}

/** Lecture du signal sous la session de l'appareil (délai court : boucle réseau). */
class SyncHintClient(private val store: SupervisionStore) {
    private val client = SupabaseClient(store, Http.syncClient)

    suspend fun fetch(nowElapsedMs: Long): SyncHint.Hint? {
        if (nowElapsedMs < missingUntil) return null
        val e = store.load() ?: return null
        return when (val res = client.rpc("device_sync_hint", JSONObject().put("p_device", e.deviceId))) {
            is SupabaseClient.GetResult.Ok -> SyncHint.parse(res.body)
            is SupabaseClient.GetResult.Error -> {
                if (SyncHint.rpcMissing(res.code)) missingUntil = nowElapsedMs + SyncHint.MISSING_RPC_BACKOFF_MS
                null
            }
        }
    }

    private companion object {
        @Volatile var missingUntil = 0L
    }
}

/**
 * LOT 17 (revue N2) — accusé de l'appareil : fréquence des relevés RÉELLEMENT
 * appliquée, et relevé complet réussi (device_report_ack, 0060). La console ne dit
 * « appliqué » qu'après cet accusé. Serveur sans la RPC : accusé ignoré (repli).
 */
class ReportAckClient(private val store: SupervisionStore) {
    private val client = SupabaseClient(store, Http.syncClient)

    suspend fun ack(intervalMin: Int, report: Boolean): Boolean {
        val now = android.os.SystemClock.elapsedRealtime()
        if (now < missingUntil) return false
        val e = store.load() ?: return false
        val args = JSONObject().put("p_device", e.deviceId).put("p_interval_min", intervalMin).put("p_report", report)
        return when (val res = client.rpc("device_report_ack", args)) {
            is SupabaseClient.GetResult.Ok -> true
            is SupabaseClient.GetResult.Error -> {
                if (SyncHint.rpcMissing(res.code)) missingUntil = now + SyncHint.MISSING_RPC_BACKOFF_MS
                false
            }
        }
    }

    private companion object {
        @Volatile var missingUntil = 0L
    }
}

/**
 * LOT 17 (revue N5) — accusé de la cadence de position RÉELLEMENT appliquée
 * (device_location_ack, 0061) : la console n'affiche « 1 min » comme appliqué
 * qu'après lui (une appli plus ancienne applique au moins 5 min, sans accusé).
 */
class LocationAckClient(private val store: SupervisionStore) {
    private val client = SupabaseClient(store, Http.syncClient)

    suspend fun ack(intervalSec: Int): Boolean {
        val now = android.os.SystemClock.elapsedRealtime()
        if (now < missingUntil) return false
        val e = store.load() ?: return false
        val args = JSONObject().put("p_device", e.deviceId).put("p_interval_sec", intervalSec)
        return when (val res = client.rpc("device_location_ack", args)) {
            is SupabaseClient.GetResult.Ok -> true
            is SupabaseClient.GetResult.Error -> {
                if (SyncHint.rpcMissing(res.code)) missingUntil = now + SyncHint.MISSING_RPC_BACKOFF_MS
                false
            }
        }
    }

    private companion object {
        @Volatile var missingUntil = 0L
    }
}

/**
 * LOT 30 — cette version de l'appli DÉCLARE qu'elle sait lire le temps restant du mode
 * direct (device_direct_ack, 0093) : la console ne dit « appli enfant trop ancienne pour
 * le mode direct » que si cette déclaration manque. Une seule fois par appairage et par
 * version de l'appli ([DirectAckMemo], mémorisé ici : un redémarrage n'en renvoie pas).
 */
class DirectAckClient(context: Context, private val store: SupervisionStore) {
    private val client = SupabaseClient(store, Http.syncClient)
    private val prefs = (context.applicationContext ?: context).getSharedPreferences(FILE, Context.MODE_PRIVATE)

    private fun last(): DirectAckMemo? =
        prefs.getString(KEY_DEVICE, null)?.let { DirectAckMemo(it, prefs.getInt(KEY_VERSION, 0)) }

    suspend fun ackOnce(deviceId: String, versionCode: Int) {
        if (!DirectAckMemo.needsAck(last(), deviceId, versionCode)) return
        val now = SystemClock.elapsedRealtime()
        if (refusedFor == deviceId && now < retryAt) return
        when (val res = client.rpc("device_direct_ack", JSONObject().put("p_device", deviceId))) {
            is SupabaseClient.GetResult.Ok -> prefs.edit().putString(KEY_DEVICE, deviceId).putInt(KEY_VERSION, versionCode).apply()
            is SupabaseClient.GetResult.Error -> if (DirectAckMemo.waitsBeforeRetry(res.code)) {
                refusedFor = deviceId
                retryAt = now + SyncHint.MISSING_RPC_BACKOFF_MS
            }
        }
    }

    private companion object {
        const val FILE = "lot30_direct_ack"
        const val KEY_DEVICE = "device_id"
        const val KEY_VERSION = "version_code"
        @Volatile var refusedFor: String? = null
        @Volatile var retryAt = 0L
    }
}
