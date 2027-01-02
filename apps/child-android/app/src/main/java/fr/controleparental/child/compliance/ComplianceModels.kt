package fr.controleparental.child.compliance

import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 21 — Contrat « application enfant » du LOT 15 (docs/18-COMPTE-CONFORMITE.md §2),
 * lecture PURE des réponses du serveur (testée sur JVM, sans Android) :
 *  - accord de l'enfant (`child_record_assent`, lecture de `consents`) ;
 *  - journal de l'enfant (`child_audit_log`) ;
 *  - demandes sur ses données (`child_request_data`, `child_cancel_data_request`,
 *    `data_requests`) ;
 *  - notes sur l'âge (`child_notices`).
 * Les erreurs levées par ces RPC arrivent en `{ "code": "<SQLSTATE>", "message": "<code>" }` :
 * seul `message` porte le code du contrat ([errorCode]).
 */
object ComplianceModels {

    // --- Erreurs ---------------------------------------------------------------

    /** Codes d'erreur du contrat §2 que l'interface sait expliquer. */
    val KNOWN_ERRORS = setOf(
        "unauthenticated", "device_required", "missing_params", "too_many_requests",
        "invalid_kind", "already_pending", "already_handled",
    )

    /**
     * Code du contrat d'une réponse d'erreur PostgREST (champ `message`), ou null si le
     * corps n'en porte pas un connu (réseau, 5xx, corps illisible).
     */
    fun errorCode(body: String?): String? {
        val msg = body?.takeIf { it.isNotBlank() }
            ?.let { runCatching { JSONObject(it) }.getOrNull() }
            ?.opt("message") as? String
        return msg?.trim()?.takeIf { it in KNOWN_ERRORS }
    }

    // --- Accord de l'enfant (§2.1) ------------------------------------------------

    /** Bases d'un accord de l'ENFANT (le serveur choisit selon l'âge). */
    val CHILD_BASES = setOf("child_assent", "child_consent")

    data class ConsentRow(val purpose: String, val basis: String, val granted: Boolean, val version: String, val createdAt: String)

    fun parseConsents(body: String): List<ConsentRow>? {
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            ConsentRow(
                purpose = o.optString("purpose"),
                basis = o.optString("basis"),
                granted = o.optBoolean("granted", false),
                version = o.optString("version"),
                createdAt = o.optString("created_at"),
            )
        }
    }

    /**
     * Dernière réponse de l'enfant connue du serveur (accord ou refus), la plus récente
     * d'abord dans [rows] (`order=created_at.desc`) ; null s'il n'a jamais répondu.
     */
    fun latestChildAnswer(rows: List<ConsentRow>): ConsentRow? =
        rows.filter { it.basis in CHILD_BASES && it.purpose == "supervision" }.maxByOrNull { it.createdAt }

    /** Version la plus récente des textes connue du serveur (toutes lignes confondues). */
    fun serverVersion(rows: List<ConsentRow>): String? = rows.map { it.version }.filter { it.isNotBlank() }.maxOrNull()

    /**
     * Faut-il (re)proposer l'écran d'accord ? Oui tant que l'enfant n'a répondu (accord OU
     * refus : un refus est une réponse, enregistrée telle quelle) à aucune version égale ou
     * postérieure à celle des textes EMBARQUÉS ([appVersion]). Une nouvelle version des
     * textes arrive avec une mise à jour de l'application (NoticeEnfantVersionTest) : la
     * question est alors reposée. Les versions sont des dates `AAAA-MM-JJ` (ordre lexical).
     *  - [serverRows] : lecture de `consents` (null = illisible, hors ligne) ;
     *  - [localAnsweredVersion] : version déjà répondue sur ce téléphone (même hors ligne,
     *    en attente d'envoi) — jamais reposée deux fois pour la même version.
     */
    fun assentNeeded(
        appVersion: String,
        serverRows: List<ConsentRow>?,
        localAnsweredVersion: String?,
        /** Note « 15 ans » du serveur (epoch ms), null s'il n'y en a pas. */
        consentSinceMs: Long? = null,
        /** Réponse la plus récente encore en attente d'envoi (epoch ms). */
        pendingAnsweredAtMs: Long? = null,
    ): Boolean {
        val server = serverRows?.let(::latestChildAnswer)
        // Relecture (constat 3) : à 15 ans, la réponse compte comme CONSENTEMENT ; une réponse
        // enregistrée avant comme simple assentiment est redemandée une fois (le serveur fixe
        // la base à l'enregistrement : la nouvelle réponse sera `child_consent`).
        if (consentSinceMs != null && server != null && server.basis == BASIS_ASSENT &&
            (epochMs(server.createdAt) ?: Long.MAX_VALUE) < consentSinceMs &&
            (pendingAnsweredAtMs == null || pendingAnsweredAtMs < consentSinceMs)
        ) return true
        // AP-3 : le partage de la photo reste facultatif et confirmé séparément.
        // La mise à jour ne réouvre pas la question de décembre (y compris un refus).
        // Le passage aux 15 ans ci-dessus et les futures notices restent indépendants.
        val required = if (appVersion == "2027-01-02") "2026-12-29" else appVersion
        if (localAnsweredVersion != null && localAnsweredVersion >= required) return false
        return !(server != null && server.version >= required)
    }

    const val BASIS_ASSENT = "child_assent"
    const val BASIS_CONSENT = "child_consent"

    /**
     * Ouvrir l'écran d'accord de soi-même ? Seulement si la lecture SERVEUR des réponses a
     * abouti (relecture, constat 11 : hors ligne, `serverRows = null` ne veut pas dire « jamais
     * répondu »), s'il est attendu et pas encore proposé pour cette version.
     */
    fun shouldAutoOpen(serverRows: List<ConsentRow>?, needed: Boolean, alreadyShown: Boolean): Boolean =
        serverRows != null && needed && !alreadyShown

    /** Instant de la note « 15 ans » la plus récente (epoch ms), ou null. */
    fun consentAgeSince(notices: List<ChildNotice>): Long? =
        notices.filter { it.kind == "age_15" }.mapNotNull { epochMs(it.createdAt) }.maxOrNull()

    fun epochMs(iso: String): Long? = runCatching { java.time.OffsetDateTime.parse(iso).toInstant().toEpochMilli() }.getOrNull()

    /**
     * Rejeu d'une réponse en attente : déjà enregistrée par le serveur ? (réponse perdue
     * après l'écriture). Vrai si la DERNIÈRE réponse de l'enfant connue du serveur porte la
     * même décision et la même version : la renvoyer créerait un doublon.
     */
    fun alreadyRecorded(rows: List<ConsentRow>, granted: Boolean, version: String, asConsent: Boolean = false): Boolean =
        latestChildAnswer(rows)?.let {
            // Relecture N2 : réponse redemandée à 15 ans — seul un CONSENTEMENT enregistré compte.
            it.granted == granted && it.version == version && (!asConsent || it.basis == BASIS_CONSENT)
        } == true

    /**
     * Empreinte SHA-256 (hexadécimal minuscule) du texte affiché : lignes de la notice
     * jointes par un saut de ligne, précédées du titre. Le serveur la garde avec l'accord.
     */
    fun textHash(title: String, lines: List<String>): String {
        val text = (listOf(title) + lines).joinToString("\n")
        return MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }

    // --- Journal (§2.2) ---------------------------------------------------------------

    data class JournalEntry(
        val id: String,
        val action: String,
        val actorRole: String?,
        val actorName: String?,
        val createdAt: String,
        /** Pour les commandes : type (`locate`…) ; pour les demandes : `access` / `erasure`. */
        val detailKind: String?,
        /** Libellé d'une règle (nom d'appli, de site, de zone) quand le serveur en donne un. */
        val detailLabel: String?,
        /** LOT 25 — « history.erased » : nombre d'éléments effacés (jamais leur contenu). */
        val detailCount: Int? = null,
    )

    fun parseJournal(body: String): List<JournalEntry>? {
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val detail = o.optJSONObject("detail")
            JournalEntry(
                id = id,
                action = o.optString("action"),
                actorRole = o.optNullableString("actor_role"),
                actorName = o.optNullableString("actor_name"),
                createdAt = o.optString("created_at"),
                detailKind = detail?.optNullableString("kind"),
                detailLabel = detail?.optNullableString("label"),
                detailCount = detail?.takeIf { it.has("count") && !it.isNull("count") }?.optInt("count", -1)?.takeIf { it >= 0 },
            )
        }
    }

    /** Clé du libellé : action du serveur, `.` remplacé par `_` (même clé que la console). */
    fun actionKey(action: String): String = action.replace('.', '_')

    /** Curseur de la page suivante : (created_at, id) de la dernière entrée reçue. */
    fun nextCursor(page: List<JournalEntry>, limit: Int): Pair<String, String>? =
        if (page.size < limit) null else page.lastOrNull()?.let { it.createdAt to it.id }

    /** Pages successives fusionnées sans doublon, le plus récent d'abord. */
    fun mergePages(current: List<JournalEntry>, next: List<JournalEntry>): List<JournalEntry> {
        val seen = current.mapTo(HashSet()) { it.id }
        return current + next.filter { seen.add(it.id) }
    }

    // --- Demandes sur ses données (§2.3) ---------------------------------------------

    enum class RequestKind(val wire: String) { ACCESS("access"), ERASURE("erasure") }

    data class DataRequest(
        val id: String,
        val kind: String,
        val status: String,
        val childNote: String?,
        val responseNote: String?,
        val handledAt: String?,
        val createdAt: String,
    ) {
        val pending: Boolean get() = status == "pending"
    }

    /** Note facultative de l'enfant : 500 caractères au plus (le serveur tronque aussi). */
    const val NOTE_MAX = 500

    fun cleanNote(note: String?): String? = note?.trim()?.take(NOTE_MAX)?.takeIf { it.isNotEmpty() }

    fun parseRequests(body: String): List<DataRequest>? {
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            DataRequest(
                id = id,
                kind = o.optString("kind"),
                status = o.optString("status"),
                childNote = o.optNullableString("child_note"),
                responseNote = o.optNullableString("response_note"),
                handledAt = o.optNullableString("handled_at"),
                createdAt = o.optString("created_at"),
            )
        }
    }

    /** Une demande de ce type est-elle déjà en attente ? (le serveur refuserait `already_pending`) */
    fun hasPending(requests: List<DataRequest>, kind: RequestKind): Boolean =
        requests.any { it.kind == kind.wire && it.pending }

    // --- Notes sur l'âge (§2.4) ---------------------------------------------------------

    data class ChildNotice(val kind: String, val date: String?, val createdAt: String)

    /**
     * `child_notices` : `payload` peut porter la date de fin de supervision
     * (`ends_on`, `date` ou `birthday_18`, selon la note) — absente, la note reste affichée
     * sans date.
     */
    fun parseNotices(body: String): List<ChildNotice>? {
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val kind = o.optString("kind").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val payload = o.optJSONObject("payload")
            val date = payload?.let { p ->
                listOf("ends_on", "date", "majority_on", "birthday_18", "on")
                    .firstNotNullOfOrNull { k -> p.optNullableString(k) }
            }?.take(10)
            ChildNotice(kind, date, o.optString("created_at"))
        }
    }

    // --- Fin de supervision à 18 ans (§2.4, contrat 13d × LOT 15 W12) ---------------

    /**
     * La réponse de `device_supervision_state` dit-elle que la supervision s'arrête parce
     * que l'enfant a 18 ans (`cause` = `majority`) ? Sert UNIQUEMENT au message affiché :
     * le verdict de retrait reste décidé par `reason` seul (DeviceCheck.classify).
     */
    fun majorityCause(body: String?): Boolean {
        val o = body?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return false
        return o.optString("state") == "removed" && o.optNullableString("cause") == "majority"
    }

    private fun JSONObject.optNullableString(key: String): String? =
        if (isNull(key)) null else (opt(key) as? String)?.takeIf { it.isNotBlank() }
}
