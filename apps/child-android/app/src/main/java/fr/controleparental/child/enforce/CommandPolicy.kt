package fr.controleparental.child.enforce

import fr.controleparental.child.data.ReportRunner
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
    /** Position « pendant l'utilisation » seulement, service sans accès à la position : ouvrir l'app (S5). */
    const val LOCATION_NEEDS_APP_OPEN = "location_needs_app_open"
    /** « Verrouiller » sans administrateur, supervision arrêtée : RIEN n'est posé (S11). */
    const val LOCK_SUPERVISION_STOPPED = "lock_supervision_stopped"
    const val LOCK_IN_CALL = "lock_in_call"
    /** Appel en cours (112 compris) : le téléphone ne sonne pas. */
    const val RING_IN_CALL = "ring_in_call"
    /** Commande relevée par la tâche de fond : pas de son depuis un Worker (Android 15+). */
    const val RING_SUPERVISION_STOPPED = "ring_supervision_stopped"
    /** LOT 17 — « Actualiser maintenant » : relevé complet envoyé. */
    const val REPORT_SENT = "report_sent"
    /** LOT 17 — « Actualiser maintenant » : l'envoi du relevé a échoué (réseau, serveur). */
    const val REPORT_FAILED = "report_failed"
    /** LOT 18 — « Mettre à jour maintenant » : nouvelle vérification lancée. */
    const val UPDATE_CHECK_STARTED = "update_check_started"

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
     *
     * L'instant de relève est pris AVANT la requête (PolicyClient.pullCommands) :
     * le téléphone juge donc une commande échue un peu AVANT le serveur (de la
     * durée de la requête). Jamais d'exécution tardive ; en contrepartie, son
     * compte rendu « expirée » peut être refusé par le garde-fou (55000, « pas
     * encore expirée ») : il est alors retiré du registre ([reportAction]) et
     * c'est commands_pull ou la passe serveur qui marqueront la commande expirée.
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
     * Supervision arrêtée : AUCUNE pause posée. « Verrouiller » veut dire
     * « maintenant » ; une pause sans durée posée en silence s'afficherait des
     * heures plus tard, à la reprise du service, et ne finirait qu'avec « Reprendre ».
     */
    fun lockOutcome(screenLocked: Boolean, canShowPauseScreen: Boolean, serviceRunning: Boolean): Outcome = when {
        screenLocked -> Outcome.done(SCREEN_LOCKED)
        !serviceRunning -> Outcome.failed(LOCK_SUPERVISION_STOPPED)
        !canShowPauseScreen -> Outcome.failed(OVERLAY_PERMISSION_MISSING)
        else -> Outcome.done(PAUSED_NO_DEVICE_ADMIN)
    }

    /** Décision pour « Verrouiller » pendant un appel téléphonique (tour 3, T4). */
    enum class LockCall {
        /** Pas d'appel téléphonique : on verrouille. */
        PROCEED,
        /** Appel en cours, assez de temps : on attend la fin de l'appel (relève suivante, ~15 s). */
        DEFER,
        /** Appel en cours et plus le temps d'attendre : échec rapporté (`lock_in_call`). */
        FAIL,
        /**
         * Supervision arrêtée sans administrateur : rien ne pourra être posé, appel ou
         * non — on rapporte la vraie raison (`lock_supervision_stopped`, via lockOutcome)
         * sans toucher à l'écran.
         */
        NOTHING_POSSIBLE,
    }

    /** En dessous de ce temps restant, une relève suivante (~15 s) risque d'arriver trop tard. */
    const val LOCK_CALL_MIN_REMAINING_MS = 30_000L

    /**
     * Appel téléphonique en cours (112 compris) : `lockNow()` ne coupe pas l'appel mais
     * éteint l'écran d'appel (haut-parleur, clavier, raccrocher), et le téléphone ne
     * peut pas savoir si l'appel est le 112. On attend donc la fin de l'appel — mais
     * pas sans fin (tour 3, T4) :
     *  - repli (service arrêté) : la relève suivante est dans ~15 min, la commande
     *    sera échue → échec tout de suite, le parent le sait ;
     *  - il reste moins de [LOCK_CALL_MIN_REMAINING_MS] → échec ;
     *  - sinon → la commande reste « reçue » et est rejouée à la relève suivante.
     * Un appel par internet (MODE_IN_COMMUNICATION : jeu, messagerie) ne retarde
     * rien, sinon un salon vocal rendrait le verrouillage impossible.
     */
    fun lockCallDecision(audioMode: Int, remainingMs: Long, serviceRunning: Boolean, canLock: Boolean): LockCall = when {
        !serviceRunning && !canLock -> LockCall.NOTHING_POSSIBLE
        audioMode !in PHONE_CALL_MODES -> LockCall.PROCEED
        !serviceRunning -> LockCall.FAIL
        remainingMs < LOCK_CALL_MIN_REMAINING_MS -> LockCall.FAIL
        else -> LockCall.DEFER
    }

    private val PHONE_CALL_MODES = setOf(
        RingPolicy.MODE_RINGTONE, RingPolicy.MODE_IN_CALL, RingPolicy.MODE_CALL_SCREENING, RingPolicy.MODE_CALL_REDIRECT,
    )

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
        CheckInResult.NEEDS_APP_OPEN -> Outcome.failed(LOCATION_NEEDS_APP_OPEN)
        CheckInResult.SUPERVISION_NOT_VISIBLE -> when {
            !serviceRunning -> Outcome.failed(SUPERVISION_STOPPED)
            !notificationsAllowed -> Outcome.failed(SUPERVISION_NOT_VISIBLE)
            else -> null
        }
    }

    /**
     * LOT 17 — résultat de « Actualiser maintenant » (refresh_report). Supervision
     * non visible : RIEN n'est collecté (seul l'état des protections est parti) et
     * le parent apprend pourquoi ; état transitoire (notification sur le point de
     * réapparaître) : null, la commande reste « reçue » et est rejouée.
     */
    fun refreshOutcome(result: ReportRunner.Outcome, serviceRunning: Boolean, notificationsAllowed: Boolean): Outcome? =
        when (result) {
            ReportRunner.Outcome.SENT, ReportRunner.Outcome.REUSED -> Outcome.done(REPORT_SENT)
            ReportRunner.Outcome.FAILED -> Outcome.failed(REPORT_FAILED)
            ReportRunner.Outcome.NOT_VISIBLE -> when {
                !serviceRunning -> Outcome.failed(SUPERVISION_STOPPED)
                !notificationsAllowed -> Outcome.failed(SUPERVISION_NOT_VISIBLE)
                else -> null
            }
            ReportRunner.Outcome.NOT_ENROLLED -> null
        }

    /**
     * Repli pour un serveur d'avant la migration 0034 (pas de statut « failed » ni
     * de colonne result_code) : seul « acked » y est accepté. Une commande expirée
     * n'y est pas rapportée (null) — elle n'est simplement pas exécutée.
     */
    fun legacyStatus(outcome: Outcome): String? =
        if (outcome.status == STATUS_EXPIRED) null else STATUS_ACKED

    /** Que faire d'un compte rendu refusé ? */
    enum class ReportAction {
        /** Serveur d'avant la migration 0034 : renvoyer l'ancien accusé « acked » seul. */
        LEGACY,
        /** Refus définitif : retirer l'entrée du registre (rien à renvoyer). */
        DROP,
        /** Panne passagère : garder l'entrée, renvoyée à une prochaine relève. */
        KEEP,
    }

    /**
     * Classe une erreur de SupabaseClient (`http_<statut>[:<code>]`, `http_0` =
     * réseau, `refresh_…`, `session_lost`…) pour un compte rendu de commande :
     *   * `:55000` (garde-fou : « déjà clôturée » ou « pas encore expirée ») → DROP.
     *     Testé AVANT la règle des 5xx : PostgREST renvoie la classe 55 en HTTP 500,
     *     elle serait sinon renvoyée indéfiniment ;
     *   * `:PGRST204` (colonne result_code inconnue) ou `:22P02` (statut « failed »
     *     inconnu de l'enum) → LEGACY ; SEULS ces deux codes signent l'ancien serveur ;
     *   * autre 4xx (dont `http_403:42501`, interdit) → DROP, sauf 401 (session),
     *     408 et 429 (passagers) → KEEP ;
     *   * 5xx, réseau, session à rafraîchir, code inconnu → KEEP.
     */
    fun reportAction(errorCode: String): ReportAction {
        val sqlState = errorCode.substringAfter(':', "")
        if (sqlState == SQLSTATE_NOT_IN_STATE) return ReportAction.DROP
        if (sqlState == PGRST_UNKNOWN_COLUMN || sqlState == SQLSTATE_INVALID_ENUM) return ReportAction.LEGACY
        val status = if (errorCode.startsWith("http_")) {
            errorCode.removePrefix("http_").substringBefore(':').toIntOrNull()
        } else {
            null
        }
        return when {
            status == null -> ReportAction.KEEP
            status in 400..499 && status !in TRANSIENT_4XX -> ReportAction.DROP
            else -> ReportAction.KEEP
        }
    }

    private const val SQLSTATE_NOT_IN_STATE = "55000"
    private const val PGRST_UNKNOWN_COLUMN = "PGRST204"
    private const val SQLSTATE_INVALID_ENUM = "22P02"
    private val TRANSIENT_4XX = setOf(401, 408, 429)

    /**
     * Relève : repli sur l'ancienne lecture directe SEULEMENT si la RPC
     * commands_pull est absente (`http_404`, PostgREST PGRST202 — migration 0035
     * pas appliquée). Toute autre erreur : rien n'est traité à cette relève.
     */
    fun pullFallsBackToLegacy(errorCode: String): Boolean =
        errorCode == "http_404" || errorCode.startsWith("http_404:")

    // --- Mémoire des commandes exécutées dont le compte rendu n'est pas parti --
    // (réseau coupé juste après l'exécution) : à la relève suivante, le compte
    // rendu est renvoyé SANS réexécuter la commande (pas de deuxième sonnerie,
    // pas de pause reposée après une reprise).

    const val LEDGER_MAX = 32

    /** Comptes rendus du registre renvoyés au plus par relève, hors commandes relevées. */
    const val LEDGER_RESEND_MAX = 8

    /** Issue de l'envoi d'un compte rendu (PolicyClient.reportCommand). */
    enum class Delivery {
        /** Reçu par le serveur. */
        SENT,
        /** Refus définitif ([reportAction] = DROP) : ne jamais le renvoyer. */
        REFUSED,
        /** Panne passagère : à renvoyer à une prochaine relève. */
        RETRY_LATER,
    }

    fun ledgerGet(json: String?, id: String): Outcome? =
        ledgerEntries(json).firstOrNull { it.id == id }?.outcome

    /**
     * Compte rendu refusé définitivement alors que la commande était encore
     * relevée : elle n'est ni réexécutée ni renvoyée tant que le serveur la relève.
     */
    fun ledgerRefused(json: String?, id: String): Boolean =
        ledgerEntries(json).any { it.id == id && it.refused }

    /** Ajoute (ou remplace) [id] ; ne garde que les [LEDGER_MAX] plus récentes. */
    fun ledgerPut(json: String?, id: String, outcome: Outcome): String {
        val kept = ledgerEntries(json).filter { it.id != id } + LedgerEntry(id, outcome, refused = false)
        return ledgerToJson(kept.takeLast(LEDGER_MAX))
    }

    fun ledgerRemove(json: String?, id: String): String =
        ledgerToJson(ledgerEntries(json).filter { it.id != id })

    /**
     * Registre après le compte rendu d'une commande ENCORE RELEVÉE : reçu → retiré ;
     * panne passagère → inchangé ; refus définitif → GARDÉ mais marqué refusé. Le
     * retirer ferait réexécuter la commande à la relève suivante (elle est encore
     * « reçue » pour le serveur) ; il est oublié dès qu'elle quitte la relève
     * ([ledgerForgetRefused]).
     */
    fun ledgerAfterReport(json: String?, id: String, delivery: Delivery): String? = when (delivery) {
        Delivery.SENT -> ledgerRemove(json, id)
        Delivery.RETRY_LATER -> json
        Delivery.REFUSED -> ledgerToJson(ledgerEntries(json).map { if (it.id == id) it.copy(refused = true) else it })
    }

    /** Oublie les comptes rendus refusés dont la commande n'est plus relevée (close côté serveur). */
    fun ledgerForgetRefused(json: String?, pulledIds: Set<String>): String =
        ledgerToJson(ledgerEntries(json).filter { !it.refused || it.id in pulledIds })

    /**
     * Comptes rendus du registre dont la commande n'est PAS dans la relève
     * ([pulledIds]) : elle a pu être marquée « expirée » par le serveur entre
     * l'exécution et le compte rendu (le serveur accepte alors expired → acked /
     * failed pour un compte rendu tardif), annulée, ou déjà close. On les renvoie
     * quand même, les plus anciens d'abord, au plus [max] par relève ; reçus ou
     * refusés définitivement (55000 : déjà close), ils sont retirés. Les entrées
     * déjà refusées ne sont jamais renvoyées.
     */
    fun ledgerLeftovers(json: String?, pulledIds: Set<String>, max: Int = LEDGER_RESEND_MAX): List<Pair<String, Outcome>> =
        ledgerEntries(json).filter { !it.refused && it.id !in pulledIds }.take(max).map { it.id to it.outcome }

    private data class LedgerEntry(val id: String, val outcome: Outcome, val refused: Boolean)

    private fun ledgerEntries(json: String?): List<LedgerEntry> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            LedgerEntry(id, Outcome(o.optString("status"), o.optString("code")), o.optBoolean("refused", false))
        }
    }

    private fun ledgerToJson(entries: List<LedgerEntry>): String =
        JSONArray().apply {
            entries.forEach { e ->
                val o = JSONObject().put("id", e.id).put("status", e.outcome.status).put("code", e.outcome.code)
                if (e.refused) o.put("refused", true)
                put(o)
            }
        }.toString()
}
