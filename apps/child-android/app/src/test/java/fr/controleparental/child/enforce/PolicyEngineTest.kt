package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Tests du moteur de décision PUR (LOT 2). Couvre les garde-fous critiques :
 * exemption d'urgence (112), always_allow, pause, plannings (Downtime / plages /
 * École), mode vacances, blocages app/catégorie, quotas (app/catégorie/global)
 * avec bonus, et les fenêtres franchissant minuit.
 */
class PolicyEngineTest {

    private val EMERGENCY = setOf("com.android.dialer", "fr.controleparental.child")
    private val MIN = 60_000L // 1 minute en ms

    private fun clock(dow: Int, hhmm: Int) = PolicyEngine.Clock(dow, hhmm)

    private fun eval(
        pkg: String,
        category: String? = null,
        rules: RuleSet = RuleSet.EMPTY,
        clock: PolicyEngine.Clock = clock(3, 10 * 60), // mercredi 10:00
        vacation: Boolean = false,
        pause: Boolean = false,
        usagePkgMs: Long = 0,
        usageCatMs: Long = 0,
        usageTotalMs: Long = 0,
        approved: Set<String>? = null,
        essential: Set<String> = emptySet(),
        grace: GraceInput = GraceInput.NONE,
    ): Decision = PolicyEngine.evaluate(
        pkg, category, rules, clock, vacation, pause,
        usagePkgMs, usageCatMs, usageTotalMs, EMERGENCY, approved, essential, grace,
    )

    private fun rules(
        policy: AccessPolicyData? = null,
        weekday: Map<Int, Int> = emptyMap(),
        appRules: List<AppRuleData> = emptyList(),
        schedules: List<ScheduleData> = emptyList(),
        grants: List<TimeGrantData> = emptyList(),
    ) = RuleSet(policy, weekday, appRules, schedules, grants)

    private fun policy(
        daily: Int? = null, blockNew: Boolean = false,
        grace: Boolean = true, graceMinutes: Int = 1, graceUses: Int = 1,
    ) = AccessPolicyData(
        enforcementMode = "standard", dailyLimitMinutes = daily,
        graceEnabled = grace, graceMinutes = graceMinutes, graceUsesPerDay = graceUses,
        blockNewApps = blockNew, maxContentRating = null, lockSystemSettings = false,
        vacationFrom = null, vacationUntil = null,
    )

    @Test fun emergencyNeverBlocked() {
        // Même sous pause et blocage global, le composeur d'urgence passe.
        val r = rules(policy(daily = 0), appRules = listOf(AppRuleData("package", "com.android.dialer", "block", null)))
        val d = eval("com.android.dialer", rules = r, pause = true, usageTotalMs = 999 * MIN)
        assertFalse(d.blocked)
        assertEquals(BlockReason.EMERGENCY_EXEMPT, d.reason)
    }

    @Test fun alwaysAllowBypassesEverything() {
        val r = rules(
            policy(daily = 0),
            appRules = listOf(AppRuleData("package", "com.edu.app", "always_allow", null)),
            schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 0, 1440)))),
        )
        val d = eval("com.edu.app", rules = r, pause = true, usageTotalMs = 999 * MIN)
        assertFalse(d.blocked)
        assertEquals(BlockReason.ALWAYS_ALLOWED, d.reason)
    }

    @Test fun blockedAppIsBlocked() {
        val r = rules(appRules = listOf(AppRuleData("package", "com.game", "block", null)))
        assertEquals(BlockReason.BLOCK_APP, eval("com.game", rules = r).reason)
    }

    @Test fun pauseBlocksOrdinaryApp() {
        val d = eval("com.game", pause = true)
        assertTrue(d.blocked)
        assertEquals(BlockReason.PAUSED, d.reason)
    }

    @Test fun downtimeBlocksInsideWindowOnly() {
        // Downtime 21:00 → 07:00 tous les jours.
        val sched = ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 21 * 60, 7 * 60)))
        val r = rules(schedules = listOf(sched))
        // 22:00 mercredi → bloqué (partie "soir" du jour courant).
        assertEquals(BlockReason.SCHEDULE_DOWNTIME, eval("com.game", rules = r, clock = clock(3, 22 * 60)).reason)
        // 06:00 mercredi → bloqué (partie "matin", issue de la veille).
        assertEquals(BlockReason.SCHEDULE_DOWNTIME, eval("com.game", rules = r, clock = clock(3, 6 * 60)).reason)
        // 10:00 mercredi → autorisé.
        assertFalse(eval("com.game", rules = r, clock = clock(3, 10 * 60)).blocked)
    }

    @Test fun vacationSuspendsSchedules() {
        val sched = ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 0, 1440)))
        val r = rules(schedules = listOf(sched))
        assertFalse(eval("com.game", rules = r, vacation = true).blocked)
    }

    @Test fun allowedWindowBlocksOutside() {
        // Plage autorisée 16:00 → 18:00 ; hors plage → bloqué.
        val sched = ScheduleData("s", "allowed", listOf(ScheduleWindowData(127, 16 * 60, 18 * 60)))
        val r = rules(schedules = listOf(sched))
        assertEquals(BlockReason.OUTSIDE_ALLOWED_WINDOW, eval("com.game", rules = r, clock = clock(3, 10 * 60)).reason)
        assertFalse(eval("com.game", rules = r, clock = clock(3, 17 * 60)).blocked)
    }

    @Test fun schoolModeAllowsOnlyWhitelisted() {
        val sched = ScheduleData("s", "school", listOf(ScheduleWindowData(127, 8 * 60, 16 * 60)))
        val r = rules(
            appRules = listOf(AppRuleData("package", "com.edu", "allow", null)),
            schedules = listOf(sched),
        )
        assertEquals(BlockReason.SCHOOL_MODE, eval("com.game", rules = r, clock = clock(3, 10 * 60)).reason)
        assertFalse(eval("com.edu", rules = r, clock = clock(3, 10 * 60)).blocked)
    }

    @Test fun categoryBlockUnlessAppAllowed() {
        val r = rules(appRules = listOf(AppRuleData("category", "game", "block", null)))
        assertEquals(BlockReason.BLOCK_CATEGORY, eval("com.game", category = "game", rules = r).reason)
        // Une règle d'app 'allow' surclasse le blocage de catégorie.
        val r2 = rules(appRules = listOf(
            AppRuleData("category", "game", "block", null),
            AppRuleData("package", "com.game", "allow", null),
        ))
        assertFalse(eval("com.game", category = "game", rules = r2).blocked)
    }

    @Test fun appLimitBlocksWhenReachedAndBonusExtends() {
        val r = rules(appRules = listOf(AppRuleData("package", "com.game", "limit", 30)))
        assertFalse(eval("com.game", rules = r, usagePkgMs = 29 * MIN).blocked)
        assertEquals(BlockReason.LIMIT_APP, eval("com.game", rules = r, usagePkgMs = 30 * MIN).reason)
        // +15 min de bonus sur ce package → 30 min d'usage repassent sous le quota.
        val rBonus = rules(
            appRules = listOf(AppRuleData("package", "com.game", "limit", 30)),
            grants = listOf(TimeGrantData(15, "com.game")),
        )
        assertFalse(eval("com.game", rules = rBonus, usagePkgMs = 30 * MIN).blocked)
    }

    @Test fun globalLimitWithWeekdayOverrideAndBonus() {
        // Défaut 60 min, mais mercredi (dow=3) surchargé à 20 min.
        val r = rules(policy(daily = 60), weekday = mapOf(3 to 20))
        assertEquals(BlockReason.LIMIT_GLOBAL, eval("com.x", rules = r, clock = clock(3, 10 * 60), usageTotalMs = 20 * MIN).reason)
        // Jeudi (dow=4) : pas de surcharge → 60 min.
        assertFalse(eval("com.x", rules = r, clock = clock(4, 10 * 60), usageTotalMs = 20 * MIN).blocked)
        // Bonus global +30 le mercredi → plafond 50 min.
        val rBonus = rules(policy(daily = 60), weekday = mapOf(3 to 20), grants = listOf(TimeGrantData(30, null)))
        assertFalse(eval("com.x", rules = rBonus, clock = clock(3, 10 * 60), usageTotalMs = 40 * MIN).blocked)
        assertEquals(50, PolicyEngine.effectiveGlobalLimitMinutes(rBonus, 3))
    }

    @Test fun newAppPendingWhenBlockNewAppsAndNotApproved() {
        val r = rules(policy(blockNew = true))
        assertEquals(BlockReason.NEW_APP_PENDING, eval("com.new", rules = r, approved = setOf("com.known")).reason)
        assertFalse(eval("com.known", rules = r, approved = setOf("com.known")).blocked)
        // Fonction désactivée si base d'approbation absente (null).
        assertFalse(eval("com.new", rules = r, approved = null).blocked)
    }

    @Test fun windowActiveOvernightCrossesMidnight() {
        val w = ScheduleWindowData(1 shl 3, 21 * 60, 7 * 60) // actif les mercredis
        // Mercredi 22:00 → dans la partie "soir".
        assertTrue(PolicyEngine.windowActive(w, clock(3, 22 * 60)))
        // Jeudi 06:00 → dans la partie "matin" héritée du mercredi.
        assertTrue(PolicyEngine.windowActive(w, clock(4, 6 * 60)))
        // Jeudi 08:00 → hors fenêtre.
        assertFalse(PolicyEngine.windowActive(w, clock(4, 8 * 60)))
    }

    // ------------------------------------------------------------------------
    // LOT 13a
    // ------------------------------------------------------------------------

    @Test fun categoryAlwaysAllowExemptsItsApps() {
        // Avant : « Toujours autoriser » sur une CATÉGORIE n'avait aucun effet.
        val r = rules(
            policy(daily = 0),
            appRules = listOf(AppRuleData("category", "productivity", "always_allow", null)),
            schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 0, 1440)))),
        )
        val d = eval("com.dico", category = "productivity", rules = r, pause = true, usageTotalMs = 999 * MIN)
        assertFalse(d.blocked)
        assertEquals(BlockReason.ALWAYS_ALLOWED, d.reason)
        // Une appli d'une autre catégorie reste soumise aux règles.
        assertTrue(eval("com.jeu", category = "game", rules = r, usageTotalMs = 999 * MIN).blocked)
    }

    @Test fun appRuleOverridesCategoryAlwaysAllow() {
        val cat = AppRuleData("category", "productivity", "always_allow", null)
        val blocked = rules(appRules = listOf(cat, AppRuleData("package", "com.x", "block", null)))
        assertEquals(BlockReason.BLOCK_APP, eval("com.x", category = "productivity", rules = blocked).reason)
        val limited = rules(appRules = listOf(cat, AppRuleData("package", "com.x", "limit", 10)))
        assertEquals(BlockReason.LIMIT_APP, eval("com.x", category = "productivity", rules = limited, usagePkgMs = 10 * MIN).reason)
        // « Autoriser » sur l'appli ne retire rien à l'exemption de sa catégorie.
        val allowed = rules(policy(daily = 0), appRules = listOf(cat, AppRuleData("package", "com.x", "allow", null)))
        assertEquals(BlockReason.ALWAYS_ALLOWED, eval("com.x", category = "productivity", rules = allowed).reason)
    }

    @Test fun newAppDoesNotInheritCategoryAlwaysAllow() {
        // Une appli se déclare elle-même dans une catégorie : cela ne suffit pas
        // à contourner la validation des nouvelles applis.
        val r = rules(policy(blockNew = true), appRules = listOf(AppRuleData("category", "productivity", "always_allow", null)))
        assertEquals(BlockReason.NEW_APP_PENDING, eval("com.new", category = "productivity", rules = r, approved = setOf("com.known")).reason)
        assertEquals(BlockReason.ALWAYS_ALLOWED, eval("com.known", category = "productivity", rules = r, approved = setOf("com.known")).reason)
    }

    @Test fun limitRuleValidatesANewAppWithoutLiftingItsLimit() {
        // Avant : seule « Autoriser » levait l'attente, ce qui dispensait des limites.
        val r = rules(policy(blockNew = true), appRules = listOf(AppRuleData("package", "com.new", "limit", 30)))
        assertFalse(eval("com.new", rules = r, approved = setOf("com.known"), usagePkgMs = 10 * MIN).blocked)
        assertEquals(BlockReason.LIMIT_APP, eval("com.new", rules = r, approved = setOf("com.known"), usagePkgMs = 30 * MIN).reason)
    }

    @Test fun parentValidationKeepsTheAppUnderAllLimits() {
        // Validée sans règle (demande acceptée) : plus en attente, mais limite du jour appliquée.
        val r = rules(policy(daily = 60, blockNew = true))
        val approved = setOf("com.known", "com.new")
        assertFalse(eval("com.new", rules = r, approved = approved, usageTotalMs = 59 * MIN).blocked)
        assertEquals(BlockReason.LIMIT_GLOBAL, eval("com.new", rules = r, approved = approved, usageTotalMs = 60 * MIN).reason)
    }

    @Test fun essentialSystemIsExemptUnlessExplicitlyBlocked() {
        // « Essentiel » = lanceur tiers choisi comme écran d'accueil.
        val home = "com.exemple.lanceur"
        val r = rules(
            policy(daily = 0, blockNew = true),
            appRules = listOf(AppRuleData("category", "personalization", "block", null)),
            schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 0, 1440)))),
        )
        val d = eval(home, "personalization", rules = r, pause = true, usageTotalMs = 999 * MIN,
            approved = setOf(home), essential = setOf(home))
        assertFalse(d.blocked)
        assertEquals(BlockReason.SYSTEM_EXEMPT, d.reason)
        // Le parent peut tout de même le bloquer explicitement.
        val blocked = rules(appRules = listOf(AppRuleData("package", home, "block", null)))
        assertEquals(BlockReason.BLOCK_APP, eval(home, rules = blocked, essential = setOf(home)).reason)
    }

    @Test fun essentialLauncherStillNeedsNewAppValidation() {
        // Avant : l'exemption « essentiel » passait avant la validation des
        // nouvelles applis — choisir un lanceur tiers comme accueil la contournait.
        val home = "com.exemple.lanceur"
        val r = rules(policy(blockNew = true))
        val pending = eval(home, rules = r, approved = setOf("com.known"), essential = setOf(home))
        assertTrue(pending.blocked)
        assertEquals(BlockReason.NEW_APP_PENDING, pending.reason)
        // Validé (base, ou règle « Autoriser »/« Limiter ») : exempté.
        assertEquals(BlockReason.SYSTEM_EXEMPT, eval(home, rules = r, approved = setOf(home), essential = setOf(home)).reason)
        val allowed = rules(policy(blockNew = true), appRules = listOf(AppRuleData("package", home, "allow", null)))
        assertEquals(BlockReason.SYSTEM_EXEMPT, eval(home, rules = allowed, approved = setOf("com.known"), essential = setOf(home)).reason)
        // Fonction désactivée : exempté.
        assertEquals(BlockReason.SYSTEM_EXEMPT, eval(home, rules = rules(policy()), approved = setOf("com.known"), essential = setOf(home)).reason)
        // « Bloquer » l'emporte toujours.
        val blocked = rules(policy(blockNew = true), appRules = listOf(AppRuleData("package", home, "block", null)))
        assertEquals(BlockReason.BLOCK_APP, eval(home, rules = blocked, approved = setOf("com.known"), essential = setOf(home)).reason)
    }

    @Test fun grantForEverythingExtendsEveryLimit() {
        // Avant : le bonus du parent ne repoussait que la limite du jour.
        val base = listOf(
            AppRuleData("package", "com.game", "limit", 30),
            AppRuleData("category", "game", "limit", 45),
        )
        val noBonus = rules(policy(daily = 60), appRules = base)
        val bonus = rules(policy(daily = 60), appRules = base, grants = listOf(TimeGrantData(15, null)))
        assertEquals(BlockReason.LIMIT_APP, eval("com.game", "game", noBonus, usagePkgMs = 30 * MIN).reason)
        assertFalse(eval("com.game", "game", bonus, usagePkgMs = 30 * MIN).blocked)
        assertEquals(BlockReason.LIMIT_CATEGORY, eval("com.game2", "game", noBonus, usageCatMs = 45 * MIN).reason)
        assertFalse(eval("com.game2", "game", bonus, usageCatMs = 45 * MIN).blocked)
        assertEquals(BlockReason.LIMIT_CATEGORY, eval("com.game2", "game", bonus, usageCatMs = 60 * MIN).reason)
    }

    @Test fun grantOnAnAppUnblocksWhateverLimitBlockedIt() {
        // Avant : « 15 minutes de plus » accepté ne débloquait que la limite propre à l'appli.
        val r = rules(
            policy(daily = 60),
            appRules = listOf(AppRuleData("category", "game", "limit", 45)),
            grants = listOf(TimeGrantData(15, "com.game")),
        )
        // Bloquée par la limite de CATÉGORIE → débloquée pour cette appli.
        assertFalse(eval("com.game", "game", r, usageCatMs = 45 * MIN).blocked)
        assertEquals(BlockReason.LIMIT_CATEGORY, eval("com.game", "game", r, usageCatMs = 60 * MIN).reason)
        // Bloquée par la limite du JOUR → débloquée pour cette appli seulement.
        assertFalse(eval("com.game", "game", r, usageTotalMs = 60 * MIN).blocked)
        assertEquals(BlockReason.LIMIT_GLOBAL, eval("com.other", null, r, usageTotalMs = 60 * MIN).reason)
        // Le plafond affiché inclut le bonus.
        assertEquals(60, eval("com.game", "game", r, usageCatMs = 60 * MIN).limitMinutes)
    }

    @Test fun graceIsOfferedOnceWhenALimitIsReached() {
        // Avant : grace_* était lu mais jamais utilisé.
        val r = rules(policy(daily = 60, graceMinutes = 2, graceUses = 1))
        val d = eval("com.x", rules = r, usageTotalMs = 60 * MIN)
        assertTrue(d.blocked)
        assertEquals(2, d.graceMinutes)
        assertEquals(60, d.limitMinutes)
        // Prolongation en cours : l'appli repasse, sans temps restant annoncé.
        val during = eval("com.x", rules = r, usageTotalMs = 61 * MIN, grace = GraceInput(true, 1))
        assertFalse(during.blocked)
        assertTrue(during.inGrace)
        // Prolongation terminée et déjà prise : bloqué, plus de bouton.
        val after = eval("com.x", rules = r, usageTotalMs = 62 * MIN, grace = GraceInput(false, 1))
        assertTrue(after.blocked)
        assertEquals(null, after.graceMinutes)
    }

    @Test fun graceRespectsParentSettings() {
        val off = rules(policy(daily = 60, grace = false, graceMinutes = 5))
        assertEquals(null, eval("com.x", rules = off, usageTotalMs = 60 * MIN).graceMinutes)
        val zero = rules(policy(daily = 60, graceMinutes = 0))
        assertEquals(null, eval("com.x", rules = zero, usageTotalMs = 60 * MIN).graceMinutes)
        val twice = rules(policy(daily = 60, graceMinutes = 3, graceUses = 2))
        assertEquals(3, eval("com.x", rules = twice, usageTotalMs = 60 * MIN, grace = GraceInput(false, 1)).graceMinutes)
        assertEquals(null, eval("com.x", rules = twice, usageTotalMs = 60 * MIN, grace = GraceInput(false, 2)).graceMinutes)
        // Limite à zéro (« pas du tout ») : aucune prolongation.
        val none = rules(policy(daily = 0, graceMinutes = 5))
        assertEquals(null, eval("com.x", rules = none).graceMinutes)
        // Sans ligne de réglages : valeurs par défaut du serveur (1 min, 1 fois).
        val noPolicy = rules(appRules = listOf(AppRuleData("package", "com.x", "limit", 10)))
        assertEquals(1, eval("com.x", rules = noPolicy, usagePkgMs = 10 * MIN).graceMinutes)
    }

    @Test fun graceNeverLiftsAScheduleABlockOrAPause() {
        val g = GraceInput(true, 1)
        val bedtime = rules(schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 0, 1440)))))
        assertEquals(BlockReason.SCHEDULE_DOWNTIME, eval("com.x", rules = bedtime, grace = g).reason)
        assertEquals(BlockReason.PAUSED, eval("com.x", pause = true, grace = g).reason)
        val blocked = rules(appRules = listOf(AppRuleData("package", "com.x", "block", null)))
        assertEquals(BlockReason.BLOCK_APP, eval("com.x", rules = blocked, grace = g).reason)
    }

    // --- K11 : la prolongation ne lève que ce pour quoi elle a été prise -------

    private val T0 = 1_000_000L
    private val DAY = "2026-12-01"

    @Test fun graceTakenOnOneAppDoesNotLiftAnotherAppsLimit() {
        // Avant : « Encore 1 minute » sur l'appli A levait aussi la limite de B.
        val r = rules(policy(graceMinutes = 2), appRules = listOf(
            AppRuleData("package", "com.a", "limit", 30),
            AppRuleData("package", "com.b", "limit", 30),
        ))
        val state = GraceState.NONE.use(T0, DAY, 2, "com.a", BlockReason.LIMIT_APP)
        val a = eval("com.a", rules = r, usagePkgMs = 30 * MIN, grace = state.input(T0 + MIN, DAY, "com.a"))
        assertFalse(a.blocked)
        assertTrue(a.inGrace)
        val b = eval("com.b", rules = r, usagePkgMs = 30 * MIN, grace = state.input(T0 + MIN, DAY, "com.b"))
        assertTrue(b.blocked)
        assertEquals(BlockReason.LIMIT_APP, b.reason)
        assertEquals("déjà prise aujourd'hui", null, b.graceMinutes)
    }

    @Test fun graceNeverLiftsAZeroLimit() {
        // Limite à 0 (« pas du tout ») : aucune prolongation ne la lève, quel que soit son motif.
        val r = rules(appRules = listOf(AppRuleData("package", "com.x", "limit", 0)))
        assertEquals(BlockReason.LIMIT_APP, eval("com.x", rules = r, grace = GraceInput(true, 1)).reason)
        assertEquals(BlockReason.LIMIT_APP, eval("com.x", rules = r, grace = GraceInput(true, 1, BlockReason.LIMIT_APP)).reason)
        assertEquals(BlockReason.LIMIT_APP, eval("com.x", rules = r, grace = GraceInput(true, 1, BlockReason.LIMIT_GLOBAL)).reason)
        val day = rules(policy(daily = 0))
        assertEquals(BlockReason.LIMIT_GLOBAL, eval("com.x", rules = day, grace = GraceInput(true, 1)).reason)
    }

    // --- V7 : la prolongation se rattache au PAQUET, plus au motif -------------

    @Test fun graceTakenForAnAppLimitAlsoLiftsTheDayLimitForThatApp() {
        // Avant (revue V7) : prise pour la limite d'appli, elle laissait l'appli en
        // pause dès que la limite du jour était atteinte à son tour (et inversement) :
        // « Encore 1 minute » accepté, aussitôt repris.
        val r = rules(policy(daily = 60), appRules = listOf(AppRuleData("package", "com.x", "limit", 30)))
        val forApp = GraceInput(true, 1, BlockReason.LIMIT_APP)
        // Seule la limite d'appli est atteinte : levée.
        assertFalse(eval("com.x", rules = r, usagePkgMs = 30 * MIN, usageTotalMs = 40 * MIN, grace = forApp).blocked)
        // La limite du jour l'est aussi : levée également, pour cette appli.
        val d = eval("com.x", rules = r, usagePkgMs = 30 * MIN, usageTotalMs = 60 * MIN, grace = forApp)
        assertFalse(d.blocked)
        assertTrue(d.inGrace)
        // Prise pour la limite du jour : lève aussi celle de l'appli.
        val forDay = GraceInput(true, 1, BlockReason.LIMIT_GLOBAL)
        assertFalse(eval("com.x", rules = r, usagePkgMs = 30 * MIN, usageTotalMs = 60 * MIN, grace = forDay).blocked)
        assertFalse(eval("com.x", rules = r, usagePkgMs = 10 * MIN, usageTotalMs = 60 * MIN, grace = forDay).blocked)
        // Prise pour la catégorie : lève appli, catégorie et jour.
        val all = rules(policy(daily = 60), appRules = listOf(
            AppRuleData("package", "com.x", "limit", 30), AppRuleData("category", "game", "limit", 45),
        ))
        val forCat = GraceInput(true, 1, BlockReason.LIMIT_CATEGORY)
        assertFalse(eval("com.x", "game", all, usagePkgMs = 30 * MIN, usageCatMs = 45 * MIN, usageTotalMs = 60 * MIN, grace = forCat).blocked)
    }

    @Test fun graceTakenWhenAppAndDayLimitsAreReachedTogetherFreesTheAppUntilItEnds() {
        val r = rules(policy(daily = 60, graceMinutes = 2), appRules = listOf(AppRuleData("package", "com.x", "limit", 30)))
        // Les deux limites tombent ensemble : l'écran de pause propose 2 minutes.
        val blocked = eval("com.x", rules = r, usagePkgMs = 30 * MIN, usageTotalMs = 60 * MIN)
        assertTrue(blocked.blocked)
        assertEquals(2, blocked.graceMinutes)
        val state = GraceState.NONE.use(T0, DAY, blocked.graceMinutes!!, "com.x", blocked.reason)
        // Pendant toute la prolongation (l'usage continue de croître) : libre.
        for (s in listOf(0L, MIN, 2 * MIN - 1)) {
            val d = eval("com.x", rules = r, usagePkgMs = 30 * MIN + s, usageTotalMs = 60 * MIN + s,
                grace = state.input(T0 + s, DAY, "com.x"))
            assertFalse("libre à +$s ms", d.blocked)
            assertTrue(d.inGrace)
        }
        // Fin de la prolongation : de nouveau en pause, plus de bouton (1 par jour).
        val after = eval("com.x", rules = r, usagePkgMs = 32 * MIN, usageTotalMs = 62 * MIN,
            grace = state.input(T0 + 2 * MIN, DAY, "com.x"))
        assertTrue(after.blocked)
        assertEquals(null, after.graceMinutes)
    }

    @Test fun graceTakenOnOneAppDoesNotLiftTheDayLimitForAnotherApp() {
        // La limite du jour est commune : la prolongation prise sur A ne la lève que pour A.
        val r = rules(policy(daily = 60, graceMinutes = 2))
        val state = GraceState.NONE.use(T0, DAY, 2, "com.a", BlockReason.LIMIT_GLOBAL)
        assertFalse(eval("com.a", rules = r, usageTotalMs = 60 * MIN, grace = state.input(T0 + MIN, DAY, "com.a")).blocked)
        val b = eval("com.b", rules = r, usageTotalMs = 60 * MIN, grace = state.input(T0 + MIN, DAY, "com.b"))
        assertTrue(b.blocked)
        assertEquals(BlockReason.LIMIT_GLOBAL, b.reason)
        assertEquals("déjà prise aujourd'hui", null, b.graceMinutes)
    }

    @Test fun noGraceOfferedWhenAZeroLimitIsReachedAtTheSameTime() {
        // Avant : la limite d'appli (> 0), évaluée en premier, proposait « Encore
        // 1 minute » alors qu'une limite à 0 (« pas du tout ») était atteinte en même
        // temps : la prolongation, consommée, ne pouvait rien lever.
        val app30 = AppRuleData("package", "com.x", "limit", 30)
        val cat0 = rules(appRules = listOf(app30, AppRuleData("category", "game", "limit", 0)))
        val d = eval("com.x", "game", cat0, usagePkgMs = 30 * MIN)
        assertTrue(d.blocked)
        assertEquals("motif : premier atteint (appli, catégorie, jour)", BlockReason.LIMIT_APP, d.reason)
        assertEquals(null, d.graceMinutes)
        // Limite du jour à 0 atteinte avec la limite d'appli : pas de bouton non plus.
        val day0 = rules(policy(daily = 0), appRules = listOf(app30))
        assertEquals(null, eval("com.x", rules = day0, usagePkgMs = 30 * MIN).graceMinutes)
        // Catégorie à 0 + limite du jour > 0 atteintes : pas de bouton.
        val cat0day = rules(policy(daily = 60), appRules = listOf(AppRuleData("category", "game", "limit", 0)))
        assertEquals(null, eval("com.x", "game", cat0day, usageTotalMs = 60 * MIN).graceMinutes)
        // Témoin : sans la limite à 0, le bouton est proposé.
        assertEquals(1, eval("com.x", "game", rules(appRules = listOf(app30)), usagePkgMs = 30 * MIN).graceMinutes)
        // Et une prolongation déjà en cours ne lève pas la limite à 0.
        val during = eval("com.x", "game", cat0, usagePkgMs = 30 * MIN, grace = GraceInput(true, 1))
        assertTrue(during.blocked)
        assertEquals(BlockReason.LIMIT_CATEGORY, during.reason)
        assertEquals(null, during.graceMinutes)
    }

    @Test fun remainingTimeIsTheNearestLimit() {
        val r = rules(policy(daily = 60), appRules = listOf(AppRuleData("package", "com.game", "limit", 30)))
        val d = eval("com.game", rules = r, usagePkgMs = 27 * MIN, usageTotalMs = 40 * MIN)
        assertFalse(d.blocked)
        assertEquals(3 * MIN, d.remainingMs)
        assertEquals(BlockReason.LIMIT_APP, d.remainingReason)
        val g = eval("com.game", rules = r, usagePkgMs = 5 * MIN, usageTotalMs = 58 * MIN)
        assertEquals(2 * MIN, g.remainingMs)
        assertEquals(BlockReason.LIMIT_GLOBAL, g.remainingReason)
        // Aucune limite : rien à annoncer.
        assertEquals(null, eval("com.game").remainingMs)
    }

    @Test fun scheduleBlockTellsWhenItEnds() {
        // Coucher 21:00 → 07:00.
        val r = rules(schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 21 * 60, 7 * 60)))))
        assertEquals(7 * 60, eval("com.x", rules = r, clock = clock(3, 22 * 60)).untilMinuteOfDay)
        assertEquals(7 * 60, eval("com.x", rules = r, clock = clock(3, 6 * 60)).untilMinuteOfDay)
        // Hors plage autorisée 16:00 → 18:00 : reprise à 16:00.
        val allowed = rules(schedules = listOf(ScheduleData("s", "allowed", listOf(ScheduleWindowData(127, 16 * 60, 18 * 60)))))
        assertEquals(16 * 60, eval("com.x", rules = allowed, clock = clock(3, 10 * 60)).untilMinuteOfDay)
        // Deux créneaux qui s'enchaînent : fin du second.
        val chained = rules(schedules = listOf(
            ScheduleData("a", "blocked", listOf(ScheduleWindowData(127, 17 * 60, 18 * 60))),
            ScheduleData("b", "downtime", listOf(ScheduleWindowData(127, 18 * 60, 19 * 60))),
        ))
        assertEquals(19 * 60, eval("com.x", rules = chained, clock = clock(3, 17 * 60 + 30)).untilMinuteOfDay)
        // Bloqué en permanence : pas d'heure annoncée.
        val always = rules(schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 0, 1440)))))
        assertEquals(null, eval("com.x", rules = always).untilMinuteOfDay)
    }

    // --- K7 : « Ça reprend à HH:MM » seulement si c'est vrai -------------------

    private val bedtime = ScheduleData("coucher", "downtime", listOf(ScheduleWindowData(127, 21 * 60, 7 * 60)))
    private val lunch = ScheduleData("repas", "blocked", listOf(ScheduleWindowData(127, 12 * 60, 13 * 60)))

    @Test fun bedtimeEndIsNotPromisedWhenTheCategoryIsBlocked() {
        // Avant : « reprend à 07:00 » alors que la catégorie reste bloquée.
        val r = rules(appRules = listOf(AppRuleData("category", "game", "block", null)), schedules = listOf(bedtime))
        val d = eval("com.jeu", "game", r, clock = clock(3, 22 * 60))
        assertEquals(BlockReason.SCHEDULE_DOWNTIME, d.reason)
        assertEquals(null, d.untilMinuteOfDay)
        // Appli explicitement « Autoriser » : la catégorie ne la bloque pas, l'heure reste.
        val allowed = rules(
            appRules = listOf(AppRuleData("category", "game", "block", null), AppRuleData("package", "com.jeu", "allow", null)),
            schedules = listOf(bedtime),
        )
        assertEquals(7 * 60, eval("com.jeu", "game", allowed, clock = clock(3, 22 * 60)).untilMinuteOfDay)
    }

    @Test fun bedtimeEndIsNotPromisedToAnAppAwaitingValidation() {
        val r = rules(policy(blockNew = true), schedules = listOf(bedtime))
        val d = eval("com.new", rules = r, clock = clock(3, 22 * 60), approved = setOf("com.known"))
        assertEquals(BlockReason.SCHEDULE_DOWNTIME, d.reason)
        assertEquals(null, d.untilMinuteOfDay)
        assertEquals(7 * 60, eval("com.known", rules = r, clock = clock(3, 22 * 60), approved = setOf("com.known")).untilMinuteOfDay)
    }

    @Test fun sameDaySlotEndIsNotPromisedWhenALimitIsAlreadyReached() {
        // Créneau repas 12:00 → 13:00, limite du jour déjà épuisée : à 13:00 l'appli restera en pause.
        val r = rules(policy(daily = 60), schedules = listOf(lunch))
        val d = eval("com.x", rules = r, clock = clock(3, 12 * 60 + 10), usageTotalMs = 60 * MIN)
        assertEquals(BlockReason.SCHEDULE_BLOCKED, d.reason)
        assertEquals(null, d.untilMinuteOfDay)
        // Limite d'appli épuisée : idem.
        val app = rules(appRules = listOf(AppRuleData("package", "com.x", "limit", 30)), schedules = listOf(lunch))
        assertEquals(null, eval("com.x", rules = app, clock = clock(3, 12 * 60 + 10), usagePkgMs = 30 * MIN).untilMinuteOfDay)
        // Limite pas encore atteinte : 13:00 annoncé.
        assertEquals(13 * 60, eval("com.x", rules = r, clock = clock(3, 12 * 60 + 10), usageTotalMs = 59 * MIN).untilMinuteOfDay)
        // Bonus compris : 60 min jouées sous un plafond de 60 + 15 → 13:00 annoncé.
        val bonus = rules(policy(daily = 60), schedules = listOf(lunch), grants = listOf(TimeGrantData(15, null)))
        assertEquals(13 * 60, eval("com.x", rules = bonus, clock = clock(3, 12 * 60 + 10), usageTotalMs = 60 * MIN).untilMinuteOfDay)
        // Matin du coucher (fin à 07:00 le jour même) : limite du jour à 0 → rien d'annoncé.
        val zero = rules(policy(daily = 0), schedules = listOf(bedtime))
        assertEquals(null, eval("com.x", rules = zero, clock = clock(3, 6 * 60)).untilMinuteOfDay)
    }

    @Test fun overnightSlotEndIsPromisedEvenIfYesterdaysLimitWasReached() {
        // Coucher 21:00 → 07:00 : la limite épuisée mercredi soir repart de zéro jeudi.
        val r = rules(policy(daily = 60), appRules = listOf(AppRuleData("package", "com.x", "limit", 30)), schedules = listOf(bedtime))
        val d = eval("com.x", rules = r, clock = clock(3, 22 * 60), usagePkgMs = 30 * MIN, usageTotalMs = 60 * MIN)
        assertEquals(BlockReason.SCHEDULE_DOWNTIME, d.reason)
        assertEquals(7 * 60, d.untilMinuteOfDay)
    }

    @Test fun overnightSlotEndIsNotPromisedWhenTomorrowsLimitIsZero() {
        // Jeudi (dow 4) : limite du jour à 0 → à 07:00 l'appli sera encore en pause.
        val thursdayOff = rules(policy(daily = 60), weekday = mapOf(4 to 0), schedules = listOf(bedtime))
        assertEquals(null, eval("com.x", rules = thursdayOff, clock = clock(3, 22 * 60)).untilMinuteOfDay)
        // Mercredi à 0 mais jeudi au défaut : l'heure reste annoncée.
        val wednesdayOff = rules(policy(daily = 60), weekday = mapOf(3 to 0), schedules = listOf(bedtime))
        assertEquals(7 * 60, eval("com.x", rules = wednesdayOff, clock = clock(3, 22 * 60)).untilMinuteOfDay)
        // Défaut à 0 (aucune surcharge pour jeudi).
        val noDefault = rules(policy(daily = 0), weekday = mapOf(3 to 60), schedules = listOf(bedtime))
        assertEquals(null, eval("com.x", rules = noDefault, clock = clock(3, 22 * 60)).untilMinuteOfDay)
        // Limite d'appli ou de catégorie à 0 (« pas du tout ») : tous les jours.
        val app = rules(appRules = listOf(AppRuleData("package", "com.x", "limit", 0)), schedules = listOf(bedtime))
        assertEquals(null, eval("com.x", rules = app, clock = clock(3, 22 * 60)).untilMinuteOfDay)
        val cat = rules(appRules = listOf(AppRuleData("category", "game", "limit", 0)), schedules = listOf(bedtime))
        assertEquals(null, eval("com.x", "game", cat, clock = clock(3, 22 * 60)).untilMinuteOfDay)
        // Un bonus d'aujourd'hui ne compte pas pour demain.
        val bonus = rules(policy(daily = 60), weekday = mapOf(4 to 0), schedules = listOf(bedtime), grants = listOf(TimeGrantData(30, null)))
        assertEquals(null, eval("com.x", rules = bonus, clock = clock(3, 22 * 60)).untilMinuteOfDay)
    }

    @Test fun upcomingScheduleIsAnnouncedFiveMinutesBefore() {
        val r = rules(schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 21 * 60, 7 * 60)))))
        assertEquals(null, eval("com.x", rules = r, clock = clock(3, 20 * 60 + 50)).scheduleInMinutes)
        val d = eval("com.x", rules = r, clock = clock(3, 20 * 60 + 55))
        assertFalse(d.blocked)
        assertEquals(5, d.scheduleInMinutes)
        assertEquals(BlockReason.SCHEDULE_DOWNTIME, d.scheduleReason)
        assertEquals(1, eval("com.x", rules = r, clock = clock(3, 20 * 60 + 59)).scheduleInMinutes)
        // Mode vacances : rien d'imminent.
        assertEquals(null, eval("com.x", rules = r, clock = clock(3, 20 * 60 + 55), vacation = true).scheduleInMinutes)
    }

    @Test fun upcomingScheduleGivesItsStartTime() {
        // Avant : seul « dans N minutes » (arrondi à la minute) était connu.
        val r = rules(schedules = listOf(ScheduleData("s", "blocked", listOf(ScheduleWindowData(127, 20 * 60 + 30, 21 * 60)))))
        val d = eval("com.x", rules = r, clock = clock(3, 20 * 60 + 26))
        assertFalse(d.blocked)
        assertEquals(4, d.scheduleInMinutes)
        assertEquals(20 * 60 + 30, d.scheduleStartMinuteOfDay)
        // Créneau qui commence à minuit.
        val midnight = rules(schedules = listOf(ScheduleData("s", "downtime", listOf(ScheduleWindowData(127, 0, 6 * 60)))))
        assertEquals(0, eval("com.x", rules = midnight, clock = clock(3, 23 * 60 + 57)).scheduleStartMinuteOfDay)
        // Rien d'imminent : rien d'annoncé.
        assertEquals(null, eval("com.x", rules = r, clock = clock(3, 20 * 60)).scheduleStartMinuteOfDay)
    }

    @Test fun clockPlusMinutesCrossesMidnightAndWeek() {
        assertEquals(PolicyEngine.Clock(4, 5), clock(3, 23 * 60 + 55).plusMinutes(10))
        assertEquals(PolicyEngine.Clock(0, 0), clock(6, 23 * 60 + 59).plusMinutes(1))
    }
}
