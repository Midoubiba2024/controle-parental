package fr.controleparental.child.ui.model

import fr.controleparental.child.R
import fr.controleparental.child.enforce.TodayStatus

import androidx.annotation.StringRes
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.sync.DeviceWakeClient
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.location.SosCard
import fr.controleparental.child.ui.mydata.CallConsentUi
import fr.controleparental.child.ui.mydata.ComplianceUi

/**
 * LOT 16 — État COMPLET de l'interface enfant, sans dépendance Android : les onglets
 * (ui/tabs) l'affichent tel quel, ce qui permet les captures d'écran de référence sur
 * JVM avec des données fictives. Il est construit par MyDataScreen à partir des états
 * réels (autorisations, règles, SOS…).
 */
data class ChildUiState(
    val profile: AgeProfile,
    val childName: String?,
    val reinforced: Boolean,
    val supervisionVisible: Boolean,
    val sos: SosUi,
    val today: TodayUi,
    val messages: List<ParentMessageUi>,
    val extraTime: ExtraTimeUi?,
    val rules: RulesUi,
    val shared: SharedUi,
    val settings: SettingsUi,
    /** LOT 21 — accord, journal, demandes, notes sur l'âge (ui/mydata). */
    val compliance: ComplianceUi = ComplianceUi(),
    /** LOT 24 — message mis en avant sur l'accueil (le dernier, de moins de 24 h) ; null = aucun. */
    val highlightedMessageId: String? = null,
    /** Onglet « Messages » : toute la conversation avec les parents. */
    val chat: ChatUi = ChatUi(),
)

enum class ChildTab { HOME, MESSAGES, CORAN, RULES, SHARED, SETTINGS }

/** Profil d'âge choisi par le parent (children.age_profile) ; UNKNOWN tant qu'il n'est pas synchronisé. */
enum class AgeProfile {
    YOUNG_CHILD, PRETEEN, TEEN, UNKNOWN;

    /** Accueil simplifié (peu de mots, gros pictogrammes) : jeune enfant seulement. */
    val simpleHome: Boolean get() = this == YOUNG_CHILD

    companion object {
        fun fromWire(value: String?): AgeProfile = when (value) {
            "young_child" -> YOUNG_CHILD
            "preteen" -> PRETEEN
            "teen" -> TEEN
            else -> UNKNOWN
        }
    }
}

/** Carte SOS : état VRAI (lu sur le serveur) et boutons d'appel. */
data class SosUi(
    val busy: Boolean = false,
    val failed: Boolean = false,
    @StringRes val stage: Int? = null,
    @StringRes val advice: Int? = null,
    val showCallSomeone: Boolean = false,
    val noPhone: SosCard.NoPhone = SosCard.NoPhone.NONE,
    /** LOT 20 — SOS auquel l'enfant peut ajouter message, photos, « Appeler papa » (null : aucun). */
    val extrasSosId: String? = null,
    /** LOT 20 — le serveur connaît ce SOS : les compléments peuvent partir. */
    val extrasServerKnows: Boolean = false,
    /** LOT 24 — appui répété sur SOS : « Ton SOS est déjà lancé » (le même SOS continue). */
    val alreadySent: Boolean = false,
    /** LOT 24 — phrase de l'appui répété (prévenus à nouveau / déjà prévenus / compté). */
    @StringRes val alreadySentText: Int = R.string.sos_already_sent,
) {
    val helpComing: Boolean get() = stage == R.string.sos_notif_help_title && !busy && !failed

    /** SOS clos par le parent, sans nouvel appui en cours : sa carte n'est plus urgente. */
    val ended: Boolean get() = stage == R.string.sos_stage_resolved && !busy && !failed && !alreadySent
}

/**
 * « Aujourd'hui » : [limitMinutes] = limite du jour (bonus compris) s'il en existe une ;
 * [remainingMinutes] = temps restant d'après le moteur de règles, null s'il n'est pas
 * connu à l'instant (la fleur et sa place restent, sans chiffre) ; [nextPauseMinuteOfDay] = début de la
 * prochaine pause du soir aujourd'hui ; [otherDevicesMinutes] = part du temps déjà utilisé
 * passée sur un autre appareil de l'enfant (limite commune), null si aucune ;
 * [earlierMinutes] = part passée aujourd'hui avant la nouvelle installation de l'appli.
 */
data class TodayUi(
    val localTime: java.time.LocalDateTime,
    /** Heure du coucher même après le début de la pause, pour le ciel uniquement. */
    val bedtime: Int?,
    val limitMinutes: Int? = null,
    val remainingMinutes: Int? = null,
    val nextPauseMinuteOfDay: Int? = null,
    val otherDevicesMinutes: Int? = null,
    val earlierMinutes: Int? = null,
    val apps: List<TodayStatus.App> = emptyList(),
    val play: TodayStatus.Play? = null,
    val arrivals: List<ExpectedArrival> = emptyList(),
    val needsChoice: Boolean = false,
    /** Le parent laisse-t-il « J'ai fini » et sa félicitation ? */
    val finishPraise: Boolean = true,
)

data class ParentMessageUi(
    val id: String,
    val body: String,
    val minuteOfDay: Int?,
    /** LOT 24 — heure d'envoi (epoch ms) ; null = inconnue (jamais mis en avant). */
    val sentAtMs: Long? = null,
    /** LOT 24 — jour et heure d'envoi pour le titre (« hier à 01:22 ») ; null = inconnu. */
    val sentWhen: ParentMessages.When? = null,
)

/** « Demander du temps en plus » (demande « pour tout » du registre de l'écran de pause). */
data class ExtraTimeUi(val state: RequestState, val sending: Boolean = false, val failed: Boolean = false) {
    val canRequest: Boolean get() = state == RequestState.NONE && !sending
}

// --- Mes règles ---------------------------------------------------------------

enum class PillStyle { TEAL, WARNING, SUCCESS }

data class RuleRow(val label: UiText, val value: UiText, val detail: UiText? = null, val pill: PillStyle? = null)

data class RulesUi(
    val known: Boolean,
    val screenTime: List<RuleRow> = emptyList(),
    val screenTimeNotes: List<UiText> = emptyList(),
    val schedules: List<RuleRow> = emptyList(),
    val apps: List<RuleRow> = emptyList(),
    val alwaysAllowed: List<RuleRow> = emptyList(),
    val others: List<UiText> = emptyList(),
    val filter: FilterUi? = null,
    val reading: List<UiText> = emptyList(),
    val evening: UiText? = null,
) {
    val empty: Boolean
        get() = screenTime.isEmpty() && schedules.isEmpty() && apps.isEmpty() && alwaysAllowed.isEmpty() && others.isEmpty()
}

/** Filtrage du web tel qu'il tourne sur le téléphone ([on]) et ce qu'il bloque. */
data class FilterUi(val on: Boolean, val hint: List<UiText>)

// --- Partagé ------------------------------------------------------------------

enum class SharedIcon { USAGE, APPS, DEVICE, LOCATION, MAP, SOS, ZONES, CALLS, FILTER, WEB_LOG, SAFETY, REQUESTS, MESSAGES, ALERTS, EXPORT, RETENTION, JOURNAL, MAJORITY }

data class SharedItemUi(val icon: SharedIcon, val title: UiText, val summary: UiText, val detail: UiText)

data class SharedUi(
    val items: List<SharedItemUi>,
    /** Heure (epoch ms) du dernier relevé envoyé avec succès par CET appairage ; null = aucun. */
    val lastUploadAtMs: Long?,
    val nowMs: Long,
    /** Analyse de bien-être : profils préado / ado seulement (null sinon). */
    val safety: SafetyUi?,
    /** LOT 30 — la console d'un parent est ouverte en ce moment : relevé environ chaque minute. */
    val directNow: Boolean = false,
    /** LOT 17 — fréquence des relevés choisie par les parents (minutes, 1 à 240). */
    val reportIntervalMin: Int = 15,
    /** LOT 17 — le relevé contient aussi le journal d'appels (accord de l'enfant ET autorisation, LOT 38). */
    val reportIncludesCalls: Boolean = false,
    /** Bilan de la semaine, mêmes chiffres que chez les parents (vide : pas encore de bilan). */
    val week: List<UiText> = emptyList(),
)

data class SafetyUi(
    val analysisEnabled: Boolean,
    val listenerEnabled: Boolean,
    val pauseActive: Boolean,
    /** Pause ou reprise en cours d'envoi : « Envoi… », un autre appui ne relance rien. */
    val busy: Boolean = false,
    /** LOT 36 — la pause (ou la reprise) n'a pas pu être enregistrée : à dire, avec l'état réel. */
    @StringRes val failure: Int? = null,
    val signals: List<SignalUi> = emptyList(),
)

data class SignalUi(@StringRes val category: Int, @StringRes val severity: Int, val day: String)

// --- Réglages -----------------------------------------------------------------

enum class PermissionKind {
    USAGE, OVERLAY, DEVICE_ADMIN, BATTERY,
    /** LOT 37 — « Installer des applis inconnues » : l'app installe elle-même ses mises à jour. */
    INSTALL_UPDATES,
    LOCATION, BACKGROUND_LOCATION, FILTER, CALL_LOG,
}

data class PermissionUi(
    val kind: PermissionKind,
    val granted: Boolean,
    /** Nécessaire au bon fonctionnement (sinon facultative : l'enfant peut refuser). */
    val required: Boolean,
    val title: UiText,
    val explanation: UiText,
    val actionLabel: UiText,
    /** État affiché à la place de « accordé / non accordé » (ex. batterie « Restreinte »). */
    val statusLabel: UiText? = null,
)

data class SettingsUi(
    val permissions: List<PermissionUi>,
    /** #36 — carte « Un réglage est grisé ? » (voir [RestrictedSettings]). */
    val showRestrictedSettings: Boolean,
    /** LOT 38 — interrupteur « Partager le détail de mes appels » ; null : fonction absente. */
    val calls: CallConsentUi? = null,
    val versionName: String,
    /** LOT 24 — numéro de build (versionCode), affiché « Version 295 » en bas de Réglages. */
    val versionCode: Int = 0,
    /** LOT 24 — date d'édition (BuildConfig.BUILD_TIME, ISO UTC) ; null = version de développement. */
    val buildTime: String? = null,
    /** Contrôle renforcé : état réel des protections actives (Device Owner). */
    val reinforcedStatus: ReinforcedEnforcer.Status = ReinforcedEnforcer.Status(),
    /** Lot B1 : état du réveil instantané (actif, en cours, ou indisponible avec raison). */
    val wakeStatus: DeviceWakeClient.WakeStatus = DeviceWakeClient.WakeStatus.Pending,
)
