package fr.controleparental.child.ui.mydata

import fr.controleparental.child.R
import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.UiText
import java.time.OffsetDateTime

/**
 * LOT 21 — État des écrans de conformité ouverts depuis « Mes données » (accord,
 * « Mon journal », « Mes demandes ») et des notes sur l'âge. PUR (sans Android) :
 * construit par ComplianceController, affiché par CompliancePages, testé sur JVM.
 */
enum class MyDataPage { NONE, ASSENT, JOURNAL, REQUESTS, CALLS }

/** Notice montrée : 6-10 ans (jeune enfant) ou 11 ans et plus (préado, ado). */
enum class NoticeDoc { CHILD6, CHILD11 }

enum class AssentResult { GRANTED, REFUSED, QUEUED }

/**
 * LOT 24 — Ce que montre l'écran d'accord :
 *  - CHOOSE : les deux choix (« d'accord » / « pas d'accord ») ;
 *  - SENDING : les deux choix, inactifs, pendant l'envoi de la réponse ;
 *  - DONE : la réponse est enregistrée (ou gardée pour partir plus tard) : la
 *    confirmation, un bouton principal « Retour à l'accueil » et, en action secondaire
 *    discrète, « Changer ma réponse » — plus les deux gros boutons (une 2e réponse par
 *    erreur était possible : constat du 10/12/2026).
 */
enum class AssentStage { CHOOSE, SENDING, DONE }

data class AssentUi(
    val doc: NoticeDoc,
    /** Ado (15 ans et plus) : sa réponse compte comme son consentement. */
    val teen: Boolean,
    /** Version des textes embarqués (= docs/legal). */
    val version: String,
    /** L'enfant n'a pas encore répondu à cette version (sur ce téléphone ou d'après le serveur). */
    val needed: Boolean,
    /** Dernière réponse connue (null = aucune). */
    val lastAnswer: Boolean?,
    /** Une réponse attend une connexion pour partir. */
    val pending: Boolean,
    val busy: Boolean = false,
    val result: AssentResult? = null,
    /** LOT 24 — l'enfant a touché « Changer ma réponse » : les deux choix reviennent. */
    val changing: Boolean = false,
) {
    val stage: AssentStage
        get() = when {
            busy -> AssentStage.SENDING
            result != null && !changing -> AssentStage.DONE
            else -> AssentStage.CHOOSE
        }
}

data class JournalRowUi(
    val id: String,
    val title: UiText,
    val actor: UiText,
    val detail: UiText?,
    /** Heure de l'action (epoch ms), null si illisible. */
    val atMs: Long?,
)

data class JournalUi(
    val rows: List<JournalRowUi> = emptyList(),
    val loading: Boolean = false,
    val error: Boolean = false,
    val hasMore: Boolean = false,
    val loaded: Boolean = false,
)

data class RequestRowUi(
    val id: String,
    val kind: ComplianceModels.RequestKind?,
    val status: UiText,
    val pending: Boolean,
    val sentAtMs: Long?,
    val answeredAtMs: Long?,
    val childNote: String?,
    val responseNote: String?,
)

data class RequestsUi(
    val rows: List<RequestRowUi> = emptyList(),
    val loading: Boolean = false,
    val loadError: Boolean = false,
    val loaded: Boolean = false,
    val sending: Boolean = false,
    /** Demande en cours de retrait (id). */
    val cancelling: String? = null,
    /** Dernier résultat d'une action (envoi, retrait, erreur expliquée). */
    val message: UiText? = null,
    val messageIsError: Boolean = false,
) {
    fun pendingOf(kind: ComplianceModels.RequestKind): Boolean = rows.any { it.kind == kind && it.pending }
    val anyPending: Boolean get() = rows.any { it.pending }
}

/** Note sur l'âge à afficher ([dateIso] : date de fin de supervision, `AAAA-MM-JJ`). */
data class NoticeUi(val kind: String, val dateIso: String?)

data class ComplianceUi(
    val page: MyDataPage = MyDataPage.NONE,
    val assent: AssentUi? = null,
    val journal: JournalUi = JournalUi(),
    val requests: RequestsUi = RequestsUi(),
    val notices: List<NoticeUi> = emptyList(),
    /** LOT 38 — accord sur les appels ; null : application sans la fonction, ou tablette sans téléphone. */
    val calls: CallConsentUi? = null,
) {
    /** Pastille sur l'onglet « Mes données » : réponse attendue de l'enfant. */
    val badge: Boolean get() = assent?.needed == true || calls?.asked == true
}

object ComplianceTexts {

    /** Notice adaptée à l'âge ; profil inconnu (pas encore synchronisé) : pas d'écran. */
    fun docFor(profile: AgeProfile): NoticeDoc? = when (profile) {
        AgeProfile.YOUNG_CHILD -> NoticeDoc.CHILD6
        AgeProfile.PRETEEN, AgeProfile.TEEN -> NoticeDoc.CHILD11
        AgeProfile.UNKNOWN -> null
    }

    /** Actions faites par l'enfant LUI-MÊME depuis son téléphone (auteur « toi »). */
    val CHILD_OWN_ACTIONS = setOf(
        "consent_child_recorded", "rights_requested", "rights_cancelled", "device_enrolled",
        "calls_accepted", "calls_refused", "calls_withdrawn",
    )

    /** Titre de l'entrée : libellé reformulé pour l'enfant, jamais le code brut. */
    fun titleRes(actionKey: String): Int = JournalLabels.LABELS[actionKey] ?: R.string.journal_action_unknown

    /** « Par … » : nom ET rôle de l'adulte, sinon son rôle, sinon « toi » ou « l'application ». */
    fun actor(e: ComplianceModels.JournalEntry): UiText {
        val key = ComplianceModels.actionKey(e.action)
        val roleLabel = when (e.actorRole) {
            "owner" -> R.string.journal_role_owner
            "parent" -> R.string.journal_role_parent
            "guardian" -> R.string.journal_role_guardian
            else -> null
        }
        val who: UiText = when {
            e.actorName != null && roleLabel != null ->
                UiText.Res(R.string.journal_actor_named, listOf(e.actorName, UiText.Res(roleLabel)))
            e.actorName != null -> UiText.Raw(e.actorName)
            e.actorRole == "owner" -> UiText.Res(R.string.journal_actor_owner)
            e.actorRole == "parent" -> UiText.Res(R.string.journal_actor_parent)
            e.actorRole == "guardian" -> UiText.Res(R.string.journal_actor_guardian)
            key in CHILD_OWN_ACTIONS -> UiText.Res(R.string.journal_actor_you)
            else -> UiText.Res(R.string.journal_actor_system)
        }
        return UiText.Res(R.string.journal_by, listOf(who))
    }

    fun journalRow(e: ComplianceModels.JournalEntry): JournalRowUi = JournalRowUi(
        id = e.id,
        title = UiText.Res(titleRes(ComplianceModels.actionKey(e.action))),
        actor = actor(e),
        detail = erasedDetail(e) ?: e.detailLabel?.let { UiText.Res(R.string.journal_detail_label, listOf(it)) },
        atMs = epochMs(e.createdAt),
    )

    /**
     * LOT 25 — « Ton parent a effacé N éléments de l'historique (SOS / positions / …) » :
     * le nombre et le type, jamais le contenu. Type inconnu (lot plus récent) : générique.
     */
    val ERASED_KINDS: Map<String, Int> = mapOf(
        "alerts" to R.string.journal_erased_kind_alerts,
        "sos" to R.string.journal_erased_kind_sos,
        "battery" to R.string.journal_erased_kind_battery,
        "locations" to R.string.journal_erased_kind_locations,
        "zones" to R.string.journal_erased_kind_zones,
        "web" to R.string.journal_erased_kind_web,
        "requests" to R.string.journal_erased_kind_requests,
        "messages" to R.string.journal_erased_kind_messages,
        "calls" to R.string.journal_erased_kind_calls,
        "wellbeing" to R.string.journal_erased_kind_wellbeing,
        "commands" to R.string.journal_erased_kind_commands,
    )

    fun erasedDetail(e: ComplianceModels.JournalEntry): UiText? {
        if (ComplianceModels.actionKey(e.action) != "history_erased") return null
        val count = e.detailCount ?: return null
        val kind = UiText.Res(ERASED_KINDS[e.detailKind] ?: R.string.journal_erased_kind_other)
        return UiText.Plural(R.plurals.journal_detail_erased, count, listOf(count, kind))
    }

    fun requestRow(r: ComplianceModels.DataRequest): RequestRowUi = RequestRowUi(
        id = r.id,
        kind = ComplianceModels.RequestKind.entries.firstOrNull { it.wire == r.kind },
        status = UiText.Res(
            when (r.status) {
                "pending" -> R.string.requests_status_pending
                "done" -> R.string.requests_status_done
                "declined" -> R.string.requests_status_declined
                else -> R.string.requests_status_cancelled
            },
        ),
        pending = r.pending,
        sentAtMs = epochMs(r.createdAt),
        answeredAtMs = r.handledAt?.let(::epochMs),
        childNote = r.childNote,
        responseNote = r.responseNote,
    )

    /** Erreur d'une demande, expliquée simplement (jamais le code brut). */
    fun requestError(code: String?): UiText = UiText.Res(
        when (code) {
            "already_pending" -> R.string.requests_error_already_pending
            "too_many_requests" -> R.string.requests_error_too_many
            "already_handled" -> R.string.requests_error_already_handled
            "device_required", "unauthenticated" -> R.string.requests_error_device
            else -> R.string.requests_error_offline
        },
    )

    /** Notes destinées à l'enfant : la plus récente de chaque sorte, dans un ordre fixe. */
    val CHILD_NOTICE_KINDS = listOf("majority_soon", "age_15", "profile_changed")

    fun notices(all: List<ComplianceModels.ChildNotice>): List<NoticeUi> =
        CHILD_NOTICE_KINDS.mapNotNull { kind ->
            all.filter { it.kind == kind }.maxByOrNull { it.createdAt }?.let { NoticeUi(kind, it.date) }
        }

    fun epochMs(iso: String): Long? = runCatching { OffsetDateTime.parse(iso).toInstant().toEpochMilli() }.getOrNull()
}
