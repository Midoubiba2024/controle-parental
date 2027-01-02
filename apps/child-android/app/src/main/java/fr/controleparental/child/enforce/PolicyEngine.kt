package fr.controleparental.child.enforce

import java.util.Calendar

/**
 * LOT 2 — Moteur de décision PUR (sans dépendance Android → testable).
 *
 * À partir d'un package au premier plan, de l'usage agrégé du jour et du jeu de
 * règles, décide si l'app doit être bloquée, et pourquoi.
 *
 * LIGNE ROUGE (docs/02-CONFORMITE.md) :
 *   * Les appels d'URGENCE (112) ne sont JAMAIS bloqués. Le composeur par défaut,
 *     la pile télécom et notre propre app sont dans [emergencyAllow] et sortent
 *     toujours « autorisé ». La couche service n'affiche de surcroît aucun overlay
 *     pendant un appel en cours (voir EnforcementManager).
 *   * Tout blocage est VISIBLE (overlay explicite) et réversible ; jamais furtif.
 *
 * Ordre d'évaluation (le premier qui tranche gagne) :
 *   1. Exemptions d'urgence (composeur, télécom, app de supervision, lanceur par
 *      défaut ou du système, interface système) — rien ne les bloque, pas même
 *      une règle explicite
 *   2. « Toujours autoriser » (A7) : règle de l'appli, ou règle de sa CATÉGORIE
 *      si l'appli n'a pas elle-même une règle « Bloquer » ou « Limiter » (la
 *      règle la plus précise l'emporte). Une nouvelle appli en attente de
 *      validation n'hérite PAS de l'exemption de sa catégorie.
 *   3. Règle d'app `block` → bloqué
 *   3 bis. Essentiels (lanceur TIERS choisi comme écran d'accueil) → autorisés,
 *      exemptés des pauses, horaires, blocages de catégorie et limites ; mais
 *      soumis à « Bloquer » (étape 3) et à la validation des nouvelles applis
 *      (étape 7, évaluée ici). Les Réglages ne sont PAS essentiels : ils suivent
 *      toutes les règles, comme n'importe quelle appli.
 *   4. Pause instantanée active (commande parent « à table ») → bloqué
 *   5. Plannings (sauf en mode vacances) : Downtime / plage interdite / hors plage
 *      autorisée / mode École. « Ça reprend à HH:MM » n'est annoncé que si,
 *      à la fin du créneau, les étapes 6 à 8 ne bloqueront pas l'appli.
 *   6. Règle de catégorie `block` (sauf si l'app a `allow`)
 *   7. Validation d'installation (B2) : nouvelle app non validée → en attente. Une
 *      règle d'appli « Autoriser », « Toujours autoriser » OU « Limiter » vaut
 *      validation ; le parent peut aussi valider sans créer de règle (la base
 *      [evaluate] `approvedPackages` contient alors le paquet).
 *   8. Limites de temps : appli, puis catégorie, puis jour. Bonus (time_grants) :
 *      un bonus « pour tout » repousse toutes les limites ; un bonus sur une appli
 *      repousse toutes les limites qui s'appliquent à cette appli. Ainsi une
 *      demande acceptée débloque toujours le motif qui bloquait réellement.
 *      Délai de grâce (V6) : à l'atteinte d'une limite, l'enfant peut prendre une
 *      courte prolongation, bornée par le réglage du parent. Elle est rattachée à
 *      l'APPLI où elle a été prise (voir [GraceState.input]), pas au motif : sur
 *      cette appli, jusqu'à sa fin, elle lève toutes les limites atteintes (appli,
 *      catégorie, jour) — jamais une limite à zéro (« pas du tout ») ; sur une
 *      autre appli, elle ne lève rien. Elle n'est proposée que si TOUTES les
 *      limites atteintes à cet instant sont non nulles (sinon, consommée, elle ne
 *      lèverait rien).
 */
object PolicyEngine {

    private const val MINUTES_PER_DAY = 1440

    data class Clock(val dayOfWeek: Int, val minuteOfDay: Int, val at: java.time.ZonedDateTime? = null) {
        fun plusMinutes(minutes: Int): Clock {
            at?.let { return from(it.plusMinutes(minutes.toLong())) }
            val total = minuteOfDay + minutes
            return Clock((dayOfWeek + total / MINUTES_PER_DAY) % 7, total % MINUTES_PER_DAY)
        }

        companion object {
            fun from(at: java.time.ZonedDateTime) = Clock(at.dayOfWeek.value % 7, at.hour * 60 + at.minute, at)

            fun from(cal: Calendar): Clock {
                // Calendar.DAY_OF_WEEK : 1=dimanche … 7=samedi → 0..6
                val dow = cal.get(Calendar.DAY_OF_WEEK) - 1
                val minute = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
                return Clock(dow, minute)
            }
        }
    }

    /** Horizon (minutes) de l'avertissement avant un horaire. */
    const val SCHEDULE_WARN_MINUTES = 5

    private val VALIDATING_ACTIONS = setOf("allow", "limit", "always_allow")

    /**
     * @param pkg package au premier plan
     * @param category catégorie résolue de l'app (game/social/… ou null)
     * @param rules jeu de règles courant
     * @param clock jour/minute locale
     * @param vacationActive mode vacances actif (plannings suspendus)
     * @param pauseActive une commande de pause est en cours
     * @param usagePkgMs usage du jour (ms) pour ce package
     * @param usageCatMs usage du jour (ms) pour la catégorie de ce package
     * @param usageTotalMs usage du jour (ms) tous packages confondus (hors exempts
     *        et « toujours autorisés » — voir QuotaUsage)
     * @param emergencyAllow packages jamais bloqués (composeur, télécom, nous, lanceur)
     * @param approvedPackages base d'apps connues/validées (validation d'install) ;
     *        null = fonction désactivée (ou paquet non concerné)
     * @param essentialSystem essentiels (lanceur tiers choisi comme accueil) :
     *        exemptés sauf règle « Bloquer » explicite et validation des nouvelles applis
     * @param grace délai de grâce en cours / déjà pris aujourd'hui, pour CE paquet
     */
    fun evaluate(
        pkg: String,
        category: String?,
        rules: RuleSet,
        clock: Clock,
        vacationActive: Boolean,
        pauseActive: Boolean,
        usagePkgMs: Long,
        usageCatMs: Long,
        usageTotalMs: Long,
        emergencyAllow: Set<String>,
        approvedPackages: Set<String>?,
        essentialSystem: Set<String> = emptySet(),
        grace: GraceInput = GraceInput.NONE,
    ): Decision {
        // 1) Urgence : toujours autorisé.
        if (pkg in emergencyAllow) return Decision(false, BlockReason.EMERGENCY_EXEMPT)

        val appRule = appRuleFor(rules, pkg)
        val catRule = categoryRuleFor(rules, category)
        val newAppPending = rules.policy?.blockNewApps == true && approvedPackages != null &&
            appRule?.action !in VALIDATING_ACTIONS && pkg !in approvedPackages

        // 2) Toujours autoriser (A7) : exempt de tout.
        if (isAlwaysAllowed(appRule, catRule) && !newAppPending) {
            return Decision(false, BlockReason.ALWAYS_ALLOWED)
        }

        // 3) Blocage explicite de l'app (B1).
        if (appRule?.action == "block") {
            return Decision(true, BlockReason.BLOCK_APP)
        }

        // 3 bis) Essentiels (lanceur tiers choisi comme accueil) : exemptés de tout
        // le reste, sauf de la validation des nouvelles applis.
        if (pkg in essentialSystem) {
            return if (newAppPending) Decision(true, BlockReason.NEW_APP_PENDING) else Decision(false, BlockReason.SYSTEM_EXEMPT)
        }

        // 4) Pause instantanée (A8).
        if (pauseActive) {
            return Decision(true, BlockReason.PAUSED)
        }

        val appExplicitlyAllowed = appRule?.action == "allow"
        val categoryBlocked = !appExplicitlyAllowed && catRule?.action == "block"
        // Limites d'aujourd'hui (bonus du jour compris).
        val quotas = quotasFor(
            rules, pkg, appRule, catRule, clock.dayOfWeek, rules.grantsToday, usagePkgMs, usageCatMs, usageTotalMs,
        )

        // 5) Plannings (suspendus en mode vacances).
        if (!vacationActive) {
            val reason = scheduleBlock(rules, clock, appExplicitlyAllowed)
            if (reason != null) {
                val free = (1..MINUTES_PER_DAY).firstOrNull {
                    scheduleBlock(rules, clock.plusMinutes(it), appExplicitlyAllowed) == null
                }
                // « Ça reprend à HH:MM » seulement si, à la fin du créneau, les
                // étapes 6 à 8 ne mettront pas l'appli en pause pour un autre motif.
                val until = free?.takeIf { m ->
                    val atEnd = if (clock.minuteOfDay + m < MINUTES_PER_DAY) {
                        // Même jour : l'usage ne fait que croître, une limite atteinte le reste.
                        quotas
                    } else {
                        // Lendemain : usage et bonus repartent de zéro ; seule une limite à 0 bloquera.
                        quotasFor(rules, pkg, appRule, catRule, clock.plusMinutes(m).dayOfWeek, emptyList(), 0L, 0L, 0L)
                    }
                    // Une prolongation en cours ne dure que quelques minutes : ignorée.
                    !rulesVerdict(rules.policy, categoryBlocked, newAppPending, atEnd, GraceInput.NONE).blocked
                }?.let { clock.plusMinutes(it).minuteOfDay }
                return Decision(true, reason, untilMinuteOfDay = until)
            }
        }

        // 6 à 8) Catégorie bloquée, nouvelle appli en attente, limites de temps.
        val verdict = rulesVerdict(rules.policy, categoryBlocked, newAppPending, quotas, grace)
        if (verdict.blocked) return verdict

        // Autorisé : horaire imminent (avertissement).
        val upcoming = if (vacationActive) null else (1..SCHEDULE_WARN_MINUTES).firstNotNullOfOrNull { m ->
            scheduleBlock(rules, clock.plusMinutes(m), appExplicitlyAllowed)?.let { m to it }
        }
        return verdict.copy(
            scheduleInMinutes = upcoming?.first,
            scheduleReason = upcoming?.second,
            scheduleStartMinuteOfDay = upcoming?.let { clock.plusMinutes(it.first).minuteOfDay },
        )
    }

    /** Une limite de temps applicable : plafond (bonus compris) et usage du jour. */
    private class Quota(val reason: BlockReason, val limitMinutes: Int, val usedMs: Long) {
        val remainingMs: Long get() = limitMinutes * 60_000L - usedMs
        val reached: Boolean get() = remainingMs <= 0L
    }

    /**
     * Limites qui s'appliquent à [pkg] le jour [dayOfWeek], dans l'ordre
     * d'évaluation (appli, catégorie, jour), avec les bonus de [grants] qui le
     * concernent.
     */
    private fun quotasFor(
        rules: RuleSet,
        pkg: String,
        appRule: AppRuleData?,
        catRule: AppRuleData?,
        dayOfWeek: Int,
        grants: List<TimeGrantData>,
        usagePkgMs: Long,
        usageCatMs: Long,
        usageTotalMs: Long,
    ): List<Quota> {
        val bonus = grants.filter { it.scopePackage == null || it.scopePackage == pkg }.sumOf { it.bonusMinutes }
        val quotas = ArrayList<Quota>(3)
        if (appRule?.action != "allow") {
            if (appRule?.action == "limit" && appRule.dailyLimitMinutes != null) {
                quotas += Quota(BlockReason.LIMIT_APP, appRule.dailyLimitMinutes + bonus, usagePkgMs)
            }
            if (catRule?.action == "limit" && catRule.dailyLimitMinutes != null) {
                quotas += Quota(BlockReason.LIMIT_CATEGORY, catRule.dailyLimitMinutes + bonus, usageCatMs)
            }
        }
        // La limite du jour s'applique aussi aux apps simplement « Autoriser ».
        val dayBase = rules.weekdayLimits[dayOfWeek] ?: rules.policy?.dailyLimitMinutes
        if (dayBase != null) quotas += Quota(BlockReason.LIMIT_GLOBAL, dayBase + bonus, usageTotalMs)
        return quotas
    }

    /**
     * Étapes 6 à 8 : blocage de catégorie, nouvelle appli en attente, limites de
     * temps ([quotas]). Renvoie la décision bloquante, ou « autorisé » avec le
     * temps restant avant la limite la plus proche.
     */
    private fun rulesVerdict(
        policy: AccessPolicyData?,
        categoryBlocked: Boolean,
        newAppPending: Boolean,
        quotas: List<Quota>,
        grace: GraceInput,
    ): Decision {
        // 6) Blocage de catégorie (sauf si l'app est explicitement autorisée).
        if (categoryBlocked) return Decision(true, BlockReason.BLOCK_CATEGORY)
        // 7) Validation d'installation (B2) : nouvelle app non validée.
        if (newAppPending) return Decision(true, BlockReason.NEW_APP_PENDING)
        // 8) Limites de temps.
        val reached = quotas.filter { it.reached }
        // Prolongation en cours sur CETTE appli (filtrée par GraceState.input) : elle
        // lève toutes les limites atteintes, quel que soit le motif pour lequel elle
        // a été prise (grace.reason n'est pas lu) — jamais une limite à 0.
        val blocking = if (grace.active) reached.filter { it.limitMinutes <= 0 } else reached
        val first = blocking.firstOrNull()
        if (first != null) {
            return Decision(
                true, first.reason,
                limitMinutes = first.limitMinutes,
                // Proposée seulement si TOUTES les limites atteintes sont non nulles :
                // sinon la prolongation, consommée, ne lèverait rien.
                graceMinutes = if (reached.all { it.limitMinutes > 0 }) graceOffered(policy, grace) else null,
            )
        }
        val inGrace = reached.isNotEmpty()
        val nearest = if (inGrace) null else quotas.minByOrNull { it.remainingMs }
        return Decision(
            false, BlockReason.ALLOWED,
            remainingMs = nearest?.remainingMs,
            remainingReason = nearest?.reason,
            inGrace = inGrace,
        )
    }

    fun appRuleFor(rules: RuleSet, pkg: String): AppRuleData? =
        rules.appRules.firstOrNull { it.targetType == "package" && it.targetValue == pkg }

    fun categoryRuleFor(rules: RuleSet, category: String?): AppRuleData? =
        category?.let { c -> rules.appRules.firstOrNull { it.targetType == "category" && it.targetValue == c } }

    /**
     * « Toujours autoriser » effectif : règle de l'appli, ou règle de la catégorie
     * tant que l'appli n'a pas sa propre règle restrictive (« Bloquer »/« Limiter »).
     */
    fun isAlwaysAllowed(appRule: AppRuleData?, catRule: AppRuleData?): Boolean =
        appRule?.action == "always_allow" ||
            (catRule?.action == "always_allow" && appRule?.action != "block" && appRule?.action != "limit")

    /**
     * Durée (minutes) de la prolongation encore disponible, ou null. Sans ligne de
     * réglages, les valeurs par défaut du serveur s'appliquent (activé, 1 min,
     * 1 fois par jour) — ce que la console affiche dans ce cas.
     */
    fun graceOffered(policy: AccessPolicyData?, grace: GraceInput): Int? {
        val enabled = policy?.graceEnabled ?: true
        val minutes = policy?.graceMinutes ?: 1
        val usesPerDay = policy?.graceUsesPerDay ?: 1
        return minutes.takeIf { enabled && it > 0 && grace.usesToday < usesPerDay }
    }

    /** Motif de blocage par un planning à cet instant, ou null. */
    private fun scheduleBlock(rules: RuleSet, clock: Clock, appExplicitlyAllowed: Boolean): BlockReason? {
        // Seule la fenêtre visée est suspendue. Les autres motifs restent prioritaires.
        val now = clock.at?.toInstant()?.toEpochMilli()
        fun active(s: ScheduleData) = s.windows.any {
            windowActive(it, clock) && rules.evening?.applies(it.id, now) != true
        }
        // Downtime / plages interdites → bloqué (sauf always_allow déjà traité).
        for (s in rules.schedules) {
            when (s.kind) {
                "downtime" -> if (active(s)) return BlockReason.SCHEDULE_DOWNTIME
                "blocked" -> if (active(s)) return BlockReason.SCHEDULE_BLOCKED
            }
        }
        if (appExplicitlyAllowed) return null
        // Plages autorisées : s'il en existe, l'usage n'est permis QUE dedans.
        val allowedSchedules = rules.schedules.filter { it.kind == "allowed" }
        if (allowedSchedules.isNotEmpty() && allowedSchedules.none { anyWindowActive(it.windows, clock) }) {
            return BlockReason.OUTSIDE_ALLOWED_WINDOW
        }
        // Mode École : pendant les fenêtres, seules les apps autorisées passent.
        if (rules.schedules.any { it.kind == "school" && active(it) }) {
            return BlockReason.SCHOOL_MODE
        }
        return null
    }

    /** Limite du jour = (surcharge jour de semaine, sinon défaut) + bonus « pour tout ». */
    fun effectiveGlobalLimitMinutes(rules: RuleSet, dayOfWeek: Int): Int? {
        val base = rules.weekdayLimits[dayOfWeek] ?: rules.policy?.dailyLimitMinutes ?: return null
        val bonus = rules.grantsToday.filter { it.scopePackage == null }.sumOf { it.bonusMinutes }
        return base + bonus
    }

    /** Une des fenêtres est-elle active maintenant (gestion du passage à minuit) ? */
    fun anyWindowActive(windows: List<ScheduleWindowData>, clock: Clock): Boolean =
        windows.any { windowActive(it, clock) }

    fun windowActive(w: ScheduleWindowData, clock: Clock): Boolean {
        val today = clock.dayOfWeek
        val yesterday = (today + 6) % 7
        if (w.endMinute > w.startMinute) {
            // Fenêtre intra-journée [start, end).
            return dowHas(w.dowMask, today) && clock.minuteOfDay >= w.startMinute && clock.minuteOfDay < w.endMinute
        }
        // Fenêtre qui franchit minuit : [start, 24h) le jour de départ, [0, end) le lendemain.
        val inEveningPart = dowHas(w.dowMask, today) && clock.minuteOfDay >= w.startMinute
        val inMorningPart = dowHas(w.dowMask, yesterday) && clock.minuteOfDay < w.endMinute
        return inEveningPart || inMorningPart
    }

    private fun dowHas(mask: Int, day: Int): Boolean = (mask and (1 shl day)) != 0
}
