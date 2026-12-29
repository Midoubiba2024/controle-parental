package fr.controleparental.child.ui.model

import fr.controleparental.child.R
import fr.controleparental.child.enforce.RuleSet

/**
 * LOT 16 — Onglet « Mes règles », construit d'après le jeu de règles RÉEL (cache
 * synchronisé par le service) : temps d'écran (par jour), horaires, applications et
 * catégories, toujours permis, autres règles. Phrases claires et non culpabilisantes.
 */
object RulesSummary {

    /** Ordre d'affichage : lundi → dimanche (0 = dimanche). */
    private val WEEK = listOf(1, 2, 3, 4, 5, 6, 0)

    fun of(rules: RuleSet?, appLabel: (String) -> String?, filter: FilterUi?): RulesUi {
        if (rules == null) return RulesUi(known = false, filter = filter)
        val p = rules.policy

        // Temps d'écran : une ligne « chaque jour », ou une ligne par jour s'ils diffèrent.
        val base = p?.dailyLimitMinutes
        val screenTime = mutableListOf<RuleRow>()
        if (rules.weekdayLimits.isEmpty()) {
            if (base != null) screenTime += RuleRow(UiText.Res(R.string.rules_every_day), perDay(base))
        } else {
            for (d in WEEK) {
                val minutes = rules.weekdayLimits[d] ?: base
                screenTime += RuleRow(UiText.DayName(d), minutes?.let { perDay(it) } ?: UiText.Res(R.string.rules_no_limit))
            }
        }
        val notes = mutableListOf<UiText>()
        val bonus = rules.grantsToday.filter { it.scopePackage == null }.sumOf { it.bonusMinutes }
        if (bonus > 0 && screenTime.isNotEmpty()) notes += UiText.Res(R.string.rules_bonus_today, listOf(durationText(bonus)))

        // Horaires : une ligne par plage, avec les jours quand ce n'est pas tous les jours.
        val schedules = rules.schedules.flatMap { s ->
            s.windows.map { w ->
                RuleRow(
                    label = UiText.Res(kindLabel(s.kind)),
                    value = UiText.Res(R.string.rules_window, listOf(UiText.TimeOfDay(w.startMinute), UiText.TimeOfDay(w.endMinute))),
                    detail = daysText(w.dowMask),
                )
            }
        }

        // Applications et catégories (hors « toujours permis », listé à part).
        val allowedToday = rules.grantsToday.mapNotNull { it.allowPackage }.toSet()
        val apps = rules.appRules.filter { it.action != "always_allow" }
            .sortedWith(compareBy({ it.targetType != "category" }, { it.targetValue }))
            .mapNotNull { r ->
                val label = targetLabel(r.targetType, r.targetValue, appLabel)
                when (r.action) {
                    "block" -> RuleRow(label, UiText.Res(R.string.rules_app_blocked), pill = PillStyle.WARNING)
                    "limit" -> RuleRow(
                        label,
                        r.dailyLimitMinutes?.let { perDay(it) } ?: UiText.Res(R.string.rules_app_limited),
                        pill = PillStyle.TEAL,
                    )
                    "allow" -> RuleRow(
                        label,
                        UiText.Res(if (r.targetType == "package" && r.targetValue in allowedToday) R.string.rules_app_allowed_today else R.string.rules_app_allowed),
                        pill = PillStyle.SUCCESS,
                    )
                    else -> null
                }
            }
        val always = rules.appRules.filter { it.action == "always_allow" }
            .map { targetLabel(it.targetType, it.targetValue, appLabel) }

        val kinds = rules.schedules.map { it.kind }.toSet()
        val others = buildList<UiText> {
            if ("school" in kinds) add(UiText.Res(R.string.rule_school_mode))
            if ("allowed" in kinds) add(UiText.Res(R.string.rule_allowed_slots))
            val from = p?.vacationFrom
            val until = p?.vacationUntil
            if (from != null && until != null) add(UiText.Res(if (p.vacationKeepBedtime) R.string.rule_vacation_bedtime else R.string.rule_vacation, listOf(from, until)))
            if (p?.blockNewApps == true) add(UiText.Res(R.string.rule_block_new_apps))
            if (p?.lockSystemSettings == true) add(UiText.Res(R.string.rule_lock_settings))
            val svAlert = p?.socialVideoAlertMinutes
            if (svAlert != null && svAlert > 0) {
                add(UiText.Res(R.string.rule_social_video_alert, listOf(durationText(svAlert))))
            }
        }
        return RulesUi(
            known = true,
            screenTime = screenTime,
            screenTimeNotes = notes,
            schedules = schedules,
            apps = apps,
            alwaysAllowed = always,
            others = others,
            filter = filter,
        )
    }

    private fun perDay(minutes: Int): UiText = UiText.Res(R.string.rules_per_day, listOf(durationText(minutes)))

    fun kindLabel(kind: String): Int = when (kind) {
        "downtime" -> R.string.rules_kind_downtime
        "blocked" -> R.string.rules_kind_blocked
        "allowed" -> R.string.rules_kind_allowed
        "school" -> R.string.rules_kind_school
        else -> R.string.rules_kind_other
    }

    /** Jours d'une plage (null = tous les jours). */
    fun daysText(mask: Int): UiText? {
        val days = WEEK.filter { (mask and (1 shl it)) != 0 }
        if (days.size == 7 || days.isEmpty()) return null
        return UiText.Joined(days.map { UiText.DayName(it, short = true) })
    }

    private fun targetLabel(type: String, value: String, appLabel: (String) -> String?): UiText =
        if (type == "category") UiText.Res(categoryLabel(value))
        else UiText.Raw(appLabel(value) ?: value)

    fun categoryLabel(category: String): Int = when (category) {
        "game" -> R.string.rules_category_game
        "video" -> R.string.rules_category_video
        "social" -> R.string.rules_category_social
        "messaging" -> R.string.rules_category_messaging
        "audio" -> R.string.rules_category_audio
        "image" -> R.string.rules_category_image
        "news" -> R.string.rules_category_news
        "maps" -> R.string.rules_category_maps
        "productivity" -> R.string.rules_category_productivity
        else -> R.string.rules_category_other
    }
}
