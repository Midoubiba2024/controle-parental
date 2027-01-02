package fr.controleparental.child.ui

import fr.controleparental.child.ui.model.ParentMessages
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.ChatMessageUi
import fr.controleparental.child.R
import fr.controleparental.child.enforce.AccessPolicyData
import fr.controleparental.child.enforce.AppRuleData
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.enforce.RuleSet
import fr.controleparental.child.enforce.ScheduleData
import fr.controleparental.child.enforce.ScheduleWindowData
import fr.controleparental.child.location.SosCard
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.ExtraTimeUi
import fr.controleparental.child.ui.model.FilterUi
import fr.controleparental.child.ui.model.ParentMessageUi
import fr.controleparental.child.ui.model.PermissionKind
import fr.controleparental.child.ui.model.PermissionUi
import fr.controleparental.child.ui.model.RulesSummary
import fr.controleparental.child.ui.model.SafetyUi
import fr.controleparental.child.ui.model.SettingsUi
import fr.controleparental.child.ui.model.SharedItems
import fr.controleparental.child.ui.model.SharedUi
import fr.controleparental.child.ui.model.SignalUi
import fr.controleparental.child.ui.model.SosUi
import fr.controleparental.child.ui.model.TodayUi
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.WeekSummary
import fr.controleparental.child.ui.mydata.CallConsentUi

/**
 * Données FICTIVES des captures d'écran de référence (famille DURAND, enfant Léa) :
 * aucune donnée réelle. Les écrans sont construits par la même logique que l'appli
 * (RulesSummary, SharedItems), avec les vrais textes de strings.xml.
 */
object ScreenFixtures {

    private const val TOUS_LES_JOURS = 0b1111111
    private const val LUNDI_VENDREDI = 0b0111110

    val rules = RuleSet(
        policy = AccessPolicyData(
            enforcementMode = "standard", dailyLimitMinutes = 120, graceEnabled = true, graceMinutes = 5, graceUsesPerDay = 1,
            blockNewApps = true, maxContentRating = null, lockSystemSettings = false, vacationFrom = null, vacationUntil = null,
        ),
        weekdayLimits = mapOf(0 to 180, 6 to 180),
        appRules = listOf(
            AppRuleData("category", "game", "limit", 60, "Après le repas, jusqu’à dimanche."),
            AppRuleData("category", "video", "limit", 45),
            AppRuleData("category", "social", "block", null),
            AppRuleData("package", "fr.exemple.telephone", "always_allow", null),
            AppRuleData("package", "fr.exemple.messages", "always_allow", null),
            AppRuleData("package", "fr.exemple.plans", "always_allow", null),
        ),
        schedules = listOf(
            ScheduleData("s1", "downtime", listOf(ScheduleWindowData(TOUS_LES_JOURS, 21 * 60, 7 * 60))),
            ScheduleData("s2", "school", listOf(ScheduleWindowData(LUNDI_VENDREDI, 8 * 60 + 30, 16 * 60 + 30))),
        ),
        grantsToday = emptyList(),
    )

    private val labels = mapOf("fr.exemple.telephone" to "Téléphone", "fr.exemple.messages" to "Messages", "fr.exemple.plans" to "Plans")

    private val filter = FilterUi(
        on = true,
        hint = listOf(UiText.Plural(R.plurals.permission_filter_blocked_categories, 2), UiText.Res(R.string.permission_filter_safe_search)),
    )

    private fun perm(kind: PermissionKind, granted: Boolean, title: Int, explanation: Int, action: Int, required: Boolean = true) =
        PermissionUi(
            kind, granted, required,
            title = UiText.Res(title), explanation = UiText.Res(explanation),
            actionLabel = UiText.Res(if (granted) R.string.permission_enabled else action),
        )

    fun permissions(allOk: Boolean): List<PermissionUi> = listOf(
        perm(PermissionKind.USAGE, true, R.string.permission_usage_title, R.string.permission_usage_explanation, R.string.permission_enable_in_settings),
        perm(PermissionKind.OVERLAY, allOk, R.string.permission_overlay_title, R.string.permission_overlay_explanation, R.string.permission_enable_in_settings),
        perm(PermissionKind.DEVICE_ADMIN, true, R.string.permission_device_admin_title, R.string.permission_device_admin_explanation, R.string.permission_device_admin_action),
        if (allOk) {
            perm(PermissionKind.BATTERY, true, R.string.permission_battery_title, R.string.permission_battery_explanation, R.string.permission_battery_action)
        } else {
            PermissionUi(
                PermissionKind.BATTERY, granted = false, required = true,
                title = UiText.Res(R.string.permission_battery_title),
                explanation = UiText.Res(R.string.permission_battery_restricted_explanation),
                actionLabel = UiText.Res(R.string.open_app_info),
                statusLabel = UiText.Res(R.string.permission_battery_restricted_status),
            )
        },
        perm(PermissionKind.INSTALL_UPDATES, allOk, R.string.permission_updates_title, R.string.permission_updates_explanation, R.string.permission_enable_in_settings),
        perm(PermissionKind.LOCATION, true, R.string.permission_location_title, R.string.permission_location_explanation, R.string.permission_location_action),
        perm(PermissionKind.BACKGROUND_LOCATION, allOk, R.string.permission_bg_location_title, R.string.permission_bg_location_explanation,
            R.string.permission_bg_location_action, required = false),
        PermissionUi(
            PermissionKind.FILTER, granted = true, required = true,
            title = UiText.Res(R.string.permission_filter_title),
            explanation = UiText.Joined(listOf(UiText.Res(R.string.permission_filter_explanation)) + filter.hint, R.string.sentence_separator),
            actionLabel = UiText.Res(R.string.permission_enabled),
        ),
    )

    private fun shared(teen: Boolean) = SharedUi(
        items = SharedItems.compute(
            SharedItems.Facts(
                location = SharedItems.LocationFacts(off = false, periodicMinutes = 15, geofenceAlertsEnabled = true),
                sosLiveMinutes = 60, zoneCount = 2, zonesActive = true,
                callLogFeature = true, callLogShared = false,
                filterFeature = true, filterOn = true, filterLogsAllSites = false,
                showSafety = teen, analysisEnabled = teen, listenerEnabled = teen, pauseActive = false,
            ),
        ),
        lastUploadAtMs = NOW - 3 * 60_000L,
        nowMs = NOW,
        safety = if (teen) {
            SafetyUi(
                analysisEnabled = true, listenerEnabled = true, pauseActive = false,
                signals = listOf(SignalUi(R.string.safety_category_harassment, R.string.safety_severity_medium, "2026-12-07")),
            )
        } else null,
        // LOT 30 : console d'un parent ouverte pour le profil préado, fermée pour le jeune enfant
        // (les deux états de la carte « Dernier envoi » sont capturés).
        directNow = teen,
        week = WeekSummary.sentences("""{"avg_ms":6000000,"previous_avg_ms":7200000,"top_app":{"package":"com.exemple.jeu","label":"Jeu fictif","ms":9600000},
            "longest":{"day":"2026-11-28","ms":10200000},"shortest":{"day":"2026-11-25","ms":2400000}}"""),
    )

    const val NOW = 1_796_000_000_000L

    fun state(
        profile: AgeProfile = AgeProfile.PRETEEN,
        allPermissionsOk: Boolean = true,
        sos: SosUi = SosUi(),
        restricted: Boolean = false,
        calls: CallConsentUi = CallConsentUi(),
    ): ChildUiState {
        val young = profile == AgeProfile.YOUNG_CHILD
        return ChildUiState(
            profile = profile,
            childName = "Léa",
            supervisionVisible = true,
            reinforced = false,
            sos = sos,
            today = TodayUi(
                localTime = java.time.LocalDateTime.of(2027, 1, 1, 15, 10),
                bedtime = if (young) 20 * 60 else 21 * 60,
                limitMinutes = if (young) 60 else 120, remainingMinutes = if (young) 30 else 75,
                nextPauseMinuteOfDay = if (young) 20 * 60 else 21 * 60,
            ),
            messages = listOf(ParentMessageUi("m1", "Pense à finir tes devoirs avant de jouer.", 14 * 60 + 42,
                sentAtMs = 1L, sentWhen = fr.controleparental.child.ui.model.ParentMessages.When(
                    fr.controleparental.child.ui.model.ParentMessages.Day.TODAY, 1, 1, 14 * 60 + 42))),
            highlightedMessageId = "m1",
            chat = conversation,
            extraTime = ExtraTimeUi(RequestState.NONE),
            rules = RulesSummary.of(rules, appLabel = { labels[it] }, filter = filter, date = java.time.LocalDate.of(2027, 1, 1)),
            shared = shared(teen = !young),
            settings = SettingsUi(permissions(allPermissionsOk), showRestrictedSettings = restricted, calls = calls, versionName = "0.1.0 (build 42)", versionCode = 42),
        )
    }

    /** LOT 36 — analyse de bien-être : « Envoi… » de la pause ou de la reprise, puis échec affiché. */
    fun pause(active: Boolean, busy: Boolean = false, failure: Int? = null): ChildUiState = state().let { s ->
        s.copy(shared = s.shared.copy(safety = s.shared.safety!!.copy(pauseActive = active, busy = busy, failure = failure)))
    }

    /** Onglet « Messages » : un message pas encore ouvert, la réponse de Léa et un message de la veille. */
    val conversation = ChatUi(
        loaded = true,
        items = listOf(
            message("m1", "Pense à finir tes devoirs avant de jouer.", mine = false, read = false, day = ParentMessages.Day.TODAY, minute = 14 * 60 + 42),
            message("c1", "Tout va bien", mine = true, read = true, day = ParentMessages.Day.TODAY, minute = 14 * 60 + 5),
            message("m0", "Tu es bien rentrée ?", mine = false, read = true, day = ParentMessages.Day.YESTERDAY, minute = 17 * 60),
        ),
    )

    private fun message(id: String, body: String, mine: Boolean, read: Boolean, day: ParentMessages.Day, minute: Int): ChatMessageUi {
        // « Aujourd'hui » des essais : le vendredi 1er janvier 2027 ; le titre du jour se calcule sur l'instant d'envoi.
        val date = if (day == ParentMessages.Day.TODAY) java.time.LocalDate.of(2027, 1, 1) else java.time.LocalDate.of(2026, 12, 31)
        val at = date.atStartOfDay(java.time.ZoneId.systemDefault()).plusMinutes(minute.toLong()).toInstant().toEpochMilli()
        return ChatMessageUi(id, body, mine, sentAtMs = at, read = read,
            sentWhen = ParentMessages.When(day, date.dayOfMonth, date.monthValue, minute))
    }

    val sosEnvoye = SosUi(stage = R.string.sos_stage_recorded, advice = R.string.sos_advice_no_device, showCallSomeone = true)
    /** LOT 20 — SOS envoyé, avec la carte des compléments (message, photos, « Appeler papa »). */
    val sosAvecComplements = sosEnvoye.copy(extrasSosId = "sos-fictif-lea", extrasServerKnows = true)
    /** SOS clos par le parent : l'état et la carte des compléments restent un moment à l'écran. */
    val sosTermine = SosUi(stage = R.string.sos_stage_resolved, extrasSosId = "sos-fictif-lea", extrasServerKnows = true)
    val sosEchoue = SosUi(failed = true, showCallSomeone = true, noPhone = SosCard.NoPhone.NONE)
}
