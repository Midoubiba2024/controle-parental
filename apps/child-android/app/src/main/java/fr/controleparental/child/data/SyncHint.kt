package fr.controleparental.child.data

import fr.controleparental.child.enforce.NetworkCadence
import org.json.JSONObject

/**
 * LOT 17 — Signal léger relu à CHAQUE relève des commandes (~15 s, écran allumé ou
 * non) : version des règles de l'enfant (incrémentée par le serveur à chaque
 * modification par le parent) et fréquence des relevés. Une version qui change
 * déclenche aussitôt une synchro des règles et des réglages de position : règles
 * appliquées en moins de 15 s. Aucun contenu.
 */
object SyncHint {

    data class Hint(val rulesVersion: Long, val reportIntervalMin: Int)

    /** Réponse de la RPC `device_sync_hint` ; null si illisible. Fréquence bornée 1..240. */
    fun parse(body: String): Hint? {
        val o = runCatching { JSONObject(body) }.getOrNull() ?: return null
        if (!o.has("rules_version") || !o.has("report_interval_min")) return null
        val version = o.optLong("rules_version", -1L).takeIf { it >= 0 } ?: return null
        val minutes = o.optInt("report_interval_min", NetworkCadence.REPORT_DEFAULT_MINUTES)
            .coerceIn(NetworkCadence.REPORT_MIN_MINUTES, NetworkCadence.REPORT_MAX_MINUTES)
        return Hint(version, minutes)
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
