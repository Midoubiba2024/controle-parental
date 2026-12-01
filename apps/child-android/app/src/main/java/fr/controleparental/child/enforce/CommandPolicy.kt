package fr.controleparental.child.enforce

import fr.controleparental.child.location.CheckInResult
import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 13d — Règles PURES des commandes parent → appareil : date limite, durée de
 * pause, résultat rapporté au parent, mémoire des commandes déjà exécutées.
 *
 * Cycle : envoyée (pending) → reçue (delivered) → exécutée (acked) ou échec
 * (failed, avec une raison) ; expirée (expired) si la date limite est passée.
 * Le téléphone n'exécute JAMAIS une commande échue.
 */
object CommandPolicy {

    // --- Statuts écrits par l'appareil ----------------------------------------
    const val STATUS_ACKED = "acked"
    const val STATUS_FAILED = "failed"
    const val STATUS_EXPIRED = "expired"

    // --- Codes de résultat (traduits en clair par la console) ------------------
    const val PAUSED = "paused"
    const val PAUSED_SUPERVISION_STOPPED = "paused_supervision_stopped"
    const val RESUMED = "resumed"
    const val SCREEN_LOCKED = "screen_locked"
    const val PAUSED_NO_DEVICE_ADMIN = "paused_no_device_admin"
    const val OVERLAY_PERMISSION_MISSING = "overlay_permission_missing"
    const val RINGING = "ringing"
    const val RING_BLOCKED_DND = "ring_blocked_dnd"
    const val RING_FAILED = "ring_failed"
    const val MESSAGE_SHOWN = "message_shown"
    const val NOTIFICATIONS_OFF = "notifications_off"
    const val POSITION_SENT = "position_sent"
    const val LOCATION_SHARING_OFF = "location_sharing_off"
    const val LOCATION_PERMISSION_DENIED = "location_permission_denied"
    const val LOCATION_UNAVAILABLE = "location_unavailable"
    const val POSITION_UPLOAD_FAILED = "position_upload_failed"
    const val SUPERVISION_NOT_VISIBLE = "supervision_not_visible"
    const val SUPERVISION_STOPPED = "supervision_stopped"
    const val EXPIRED_ON_DEVICE = "expired_on_device"
    const val UNSUPPORTED_COMMAND = "unsupported_command"

    data class Outcome(val status: String, val code: String) {
        companion object {
            fun done(code: String) = Outcome(STATUS_ACKED, code)
            fun failed(code: String) = Outcome(STATUS_FAILED, code)
            fun expired() = Outcome(STATUS_EXPIRED, EXPIRED_ON_DEVICE)
        }
    }

    data class Command(
        val id: String,
        val type: String,
        val payload: JSONObject,
        /** Temps restant avant la date limite, vu du SERVEUR à l'instant de la relève. */
        val remainingMs: Long,
    )

    /**
     * Réponse de la RPC `commands_pull` : tableau `{id,type,payload,remaining_ms}`.
     * Une entrée illisible (sans identifiant ni type) est ignorée.
     */
    fun parsePull(body: String): List<Command> {
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id")
            val type = o.optString("type")
            if (id.isEmpty() || type.isEmpty()) return@mapNotNull null
            Command(id, type, o.optJSONObject("payload") ?: JSONObject(), o.optLong("remaining_ms", 0L))
        }
    }

    /**
     * Repli pour un serveur sans la RPC (migration 0035 pas encore appliquée) :
     * lignes `{id,type,payload,expires_at}`, temps restant calculé avec l'horloge
     * du téléphone. Une date illisible vaut « échue » (échec fermé).
     */
    fun parseLegacy(body: String, nowMs: Long): List<Command> {
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id")
            val type = o.optString("type")
            if (id.isEmpty() || type.isEmpty()) return@mapNotNull null
            val expiresAt = runCatching { Instant.parse(o.optString("expires_at")).toEpochMilli() }
                .recoverCatching { java.time.OffsetDateTime.parse(o.optString("expires_at")).toInstant().toEpochMilli() }
                .getOrDefault(0L)
            Command(id, type, o.optJSONObject("payload") ?: JSONObject(), (expiresAt - nowMs).coerceAtLeast(0L))
        }
    }

    /**
     * Temps restant MAINTENANT : celui donné par le serveur à la relève, moins le
     * temps écoulé depuis (horloge monotone du téléphone, insensible à un
     * changement d'heure). ≤ 0 : la commande est échue, on ne l'exécute pas.
     */
    fun remainingNow(remainingAtFetchMs: Long, fetchedElapsedMs: Long, nowElapsedMs: Long): Long {
        val spent = (nowElapsedMs - fetchedElapsedMs).coerceAtLeast(0L)
        return remainingAtFetchMs - spent
    }

    fun isExpired(remainingAtFetchMs: Long, fetchedElapsedMs: Long, nowElapsedMs: Long): Boolean =
        remainingNow(remainingAtFetchMs, fetchedElapsedMs, nowElapsedMs) <= 0L

    /**
     * Durée de la pause en ms, ou null = jusqu'à reprise. Pour une pause avec
     * durée, la commande expire quand la pause aurait fini (règle serveur) : le
     * temps restant de la commande EST la durée de pause restante — une pause de
     * 15 minutes reçue 10 minutes plus tard ne dure que 5 minutes.
     */
    fun pauseDurationMs(payload: JSONObject, remainingMs: Long): Long? {
        if (!payload.has("duration_minutes")) return null
        val minutes = payload.optInt("duration_minutes", 0)
        if (minutes !in 1..PauseTimer.MAX_MINUTES) return null
        return minOf(minutes * 60_000L, remainingMs.coerceAtLeast(1L))
    }

    /** Message joint à une commande (pause, verrouillage, message), nettoyé. */
    fun messageOf(payload: JSONObject): String? =
        payload.optString("message").trim().takeIf { it.isNotEmpty() }?.take(PauseTimer.MAX_MESSAGE)

    /**
     * Pause : rien n'est mis en pause si l'écran de pause ne peut pas s'afficher
     * (mode Standard sans l'autorisation « superposition ») — on le dit au parent.
     */
    fun pauseOutcome(canShowPauseScreen: Boolean, serviceRunning: Boolean): Outcome = when {
        !canShowPauseScreen -> Outcome.failed(OVERLAY_PERMISSION_MISSING)
        !serviceRunning -> Outcome.done(PAUSED_SUPERVISION_STOPPED)
        else -> Outcome.done(PAUSED)
    }

    /**
     * Verrouillage : écran réellement verrouillé, sinon simple pause (administrateur
     * de l'appareil non activé) — le parent sait ce qui s'est passé.
     */
    fun lockOutcome(screenLocked: Boolean, canShowPauseScreen: Boolean, serviceRunning: Boolean): Outcome = when {
        screenLocked -> Outcome.done(SCREEN_LOCKED)
        !canShowPauseScreen -> Outcome.failed(OVERLAY_PERMISSION_MISSING)
        !serviceRunning -> Outcome.done(PAUSED_SUPERVISION_STOPPED)
        else -> Outcome.done(PAUSED_NO_DEVICE_ADMIN)
    }

    /** Faut-il poser la pause locale pour ce résultat de verrouillage / pause ? */
    fun appliesPause(outcome: Outcome): Boolean =
        outcome.code == PAUSED || outcome.code == PAUSED_SUPERVISION_STOPPED || outcome.code == PAUSED_NO_DEVICE_ADMIN

    /**
     * Position à la demande. null = état transitoire (la notification de
     * supervision va revenir) : la commande reste « reçue » et sera retentée
     * jusqu'à sa date limite.
     */
    fun locateOutcome(result: CheckInResult?, serviceRunning: Boolean, notificationsAllowed: Boolean): Outcome? = when (result) {
        CheckInResult.SENT -> Outcome.done(POSITION_SENT)
        CheckInResult.SHARING_OFF -> Outcome.failed(LOCATION_SHARING_OFF)
        CheckInResult.NO_PERMISSION -> Outcome.failed(LOCATION_PERMISSION_DENIED)
        CheckInResult.NO_FIX, null -> Outcome.failed(LOCATION_UNAVAILABLE)
        CheckInResult.UPLOAD_FAILED -> Outcome.failed(POSITION_UPLOAD_FAILED)
        CheckInResult.SUPERVISION_NOT_VISIBLE -> when {
            !serviceRunning -> Outcome.failed(SUPERVISION_STOPPED)
            !notificationsAllowed -> Outcome.failed(SUPERVISION_NOT_VISIBLE)
            else -> null
        }
    }

    /**
     * Repli pour un serveur d'avant la migration 0034 (pas de statut « failed » ni
     * de colonne result_code) : seul « acked » y est accepté. Une commande expirée
     * n'y est pas rapportée (null) — elle n'est simplement pas exécutée.
     */
    fun legacyStatus(outcome: Outcome): String? =
        if (outcome.status == STATUS_EXPIRED) null else STATUS_ACKED

    // --- Mémoire des commandes exécutées dont le compte rendu n'est pas parti --
    // (réseau coupé juste après l'exécution) : à la relève suivante, le compte
    // rendu est renvoyé SANS réexécuter la commande (pas de deuxième sonnerie,
    // pas de pause reposée après une reprise).

    const val LEDGER_MAX = 32

    fun ledgerGet(json: String?, id: String): Outcome? {
        val arr = runCatching { JSONArray(json ?: return null) }.getOrNull() ?: return null
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("id") == id) return Outcome(o.optString("status"), o.optString("code"))
        }
        return null
    }

    /** Ajoute (ou remplace) [id] ; ne garde que les [LEDGER_MAX] plus récentes. */
    fun ledgerPut(json: String?, id: String, outcome: Outcome): String {
        val kept = ledgerEntries(json).filter { it.first != id } + (id to outcome)
        return ledgerToJson(kept.takeLast(LEDGER_MAX))
    }

    fun ledgerRemove(json: String?, id: String): String =
        ledgerToJson(ledgerEntries(json).filter { it.first != id })

    private fun ledgerEntries(json: String?): List<Pair<String, Outcome>> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            id to Outcome(o.optString("status"), o.optString("code"))
        }
    }

    private fun ledgerToJson(entries: List<Pair<String, Outcome>>): String =
        JSONArray().apply {
            entries.forEach { (id, o) -> put(JSONObject().put("id", id).put("status", o.status).put("code", o.code)) }
        }.toString()
}
