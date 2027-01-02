package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13a — Logique pure autour du moteur : ce qui compte dans les limites,
 * garde d'appel, délai de grâce, demandes, écran de pause, validation des
 * nouvelles applis.
 */
class EnforcementLogicTest {

    private val MIN = 60_000L
    private val SELF = "fr.controleparental.child"
    private val HOME = "com.exemple.accueil"

    private fun rules(vararg appRules: AppRuleData) =
        RuleSet(null, emptyMap(), appRules.toList(), emptyList(), emptyList())

    // --- QuotaUsage -----------------------------------------------------------

    @Test fun launcherAndExemptPackagesDoNotConsumeQuota() {
        val usage = mapOf(HOME to 40 * MIN, "com.jeu" to 10 * MIN, SELF to 5 * MIN)
        val t = QuotaUsage.compute(usage, { "game" }, rules(), { it == HOME || it == SELF })
        assertEquals(10 * MIN, t.totalMs)
        assertEquals(10 * MIN, t.byCategory["game"])
    }

    @Test fun alwaysAllowedAppsDoNotConsumeQuota() {
        val usage = mapOf("com.lecture" to 60 * MIN, "com.jeu" to 10 * MIN, "com.dico" to 20 * MIN)
        val categories = mapOf("com.lecture" to "productivity", "com.jeu" to "game", "com.dico" to "news")
        val r = rules(
            AppRuleData("package", "com.lecture", "always_allow", null),
            AppRuleData("category", "news", "always_allow", null),
        )
        val t = QuotaUsage.compute(usage, { categories[it] }, r, { false })
        assertEquals(10 * MIN, t.totalMs)
        assertNull(t.byCategory["productivity"])
        assertNull(t.byCategory["news"])
    }

    @Test fun allowedAppCountsInDayLimitButNotInCategoryQuota() {
        val usage = mapOf("com.jeu.ok" to 30 * MIN, "com.jeu" to 10 * MIN)
        val r = rules(AppRuleData("package", "com.jeu.ok", "allow", null))
        val t = QuotaUsage.compute(usage, { "game" }, r, { false })
        assertEquals(40 * MIN, t.totalMs)
        assertEquals(10 * MIN, t.byCategory["game"])
    }

    @Test fun twoAppsSideBySideCountOnceInTheDayLimit() {
        val categories = mapOf("com.jeu" to "game", "com.jeu2" to "game", "com.video" to "video", "com.lecture" to "productivity")
        val r = rules(AppRuleData("package", "com.lecture", "always_allow", null))
        val t = QuotaUsage.computeByScreen(
            mapOf(
                setOf("com.jeu", "com.video") to 30 * MIN,        // une demi-heure d'écran, pas une heure
                setOf("com.jeu", "com.jeu2") to 10 * MIN,         // une fois dans « jeux »
                setOf("com.jeu", "com.lecture") to 5 * MIN,       // la lecture autorisée n'efface pas le jeu
                setOf("com.lecture", HOME) to 60 * MIN,           // rien qui compte
            ),
            { categories[it] }, r, { it == HOME },
        )
        assertEquals(45 * MIN, t.totalMs)
        assertEquals(mapOf("game" to 45 * MIN, "video" to 30 * MIN), t.byCategory)
    }

    // --- CallGuard / DismissHold ----------------------------------------------

    @Test fun telephonyCallOrRingingSuspendsThePauseScreen() {
        assertTrue(CallGuard.callInProgress(CallGuard.MODE_IN_CALL, null))
        assertTrue(CallGuard.callInProgress(CallGuard.MODE_RINGTONE, null))
        assertTrue(CallGuard.callInProgress(CallGuard.MODE_CALL_SCREENING, null))
        // Avant Android 12, l'état de la téléphonie complète le mode audio.
        assertTrue(CallGuard.callInProgress(0, 2))
        assertTrue(CallGuard.callInProgress(null, 1))
    }

    @Test fun noCallMeansNormalEnforcement() {
        assertFalse(CallGuard.callInProgress(0, null))     // MODE_NORMAL, état illisible (Android 12+)
        assertFalse(CallGuard.callInProgress(0, 0))
        assertFalse(CallGuard.callInProgress(null, null))
        // Discussion vocale d'un jeu / appel par Internet : pas un contournement.
        assertFalse(CallGuard.callInProgress(3, null))
    }

    @Test fun emergencyButtonHoldsThePauseScreenBackUntilTheDialerIsInFront() {
        val h = DismissHold()
        assertFalse(h.active(1_000, 500))
        h.start(10_000)
        // L'appli bloquée est encore devant (depuis avant l'appui) : rien ne revient.
        assertTrue(h.active(10_000, 2_000))
        assertTrue(h.active(15_000, 2_000))
        // Délai écoulé : retour à la règle normale.
        assertFalse(h.active(10_000 + DismissHold.HOLD_MS, 2_000))
        // L'enfant retourne dans l'appli bloquée (nouveau passage devant) : fini.
        assertFalse(h.active(12_000, 11_500))
    }

    // --- GraceState -----------------------------------------------------------

    @Test fun graceIsCountedPerDayAndBoundedInTime() {
        val s = GraceState.NONE.use(1_000_000, "2026-12-01", 2, "com.jeu", BlockReason.LIMIT_APP)
        assertEquals(1, s.usesOn("2026-12-01"))
        assertEquals(0, s.usesOn("2026-12-02"))
        assertTrue(s.activeAt(1_000_000 + MIN, "2026-12-01"))
        assertFalse(s.activeAt(1_000_000 + 2 * MIN, "2026-12-01"))
        assertEquals(GraceInput(true, 1, BlockReason.LIMIT_APP), s.input(1_000_000 + MIN, "2026-12-01", "com.jeu"))
        assertEquals(GraceInput(false, 1), s.input(1_000_000 + 2 * MIN, "2026-12-01", "com.jeu"))
        assertEquals(2, s.use(2_000_000, "2026-12-01", 2, "com.autre", BlockReason.LIMIT_GLOBAL).usesOn("2026-12-01"))
        assertEquals(1, s.use(2_000_000, "2026-12-02", 2, "com.jeu", BlockReason.LIMIT_APP).usesOn("2026-12-02"))
    }

    @Test fun graceCoversOnlyTheAppItWasTakenOn() {
        // Avant : une prolongation prise sur une appli levait les limites de toutes.
        val s = GraceState.NONE.use(1_000_000, "2026-12-01", 2, "com.a", BlockReason.LIMIT_APP)
        assertTrue(s.input(1_000_000 + MIN, "2026-12-01", "com.a").active)
        val other = s.input(1_000_000 + MIN, "2026-12-01", "com.b")
        assertFalse(other.active)
        assertEquals("déjà prise aujourd'hui", 1, other.usesToday)
        // Ancien format (sans appli) : vaut pour toutes, le temps qu'elle se termine.
        val old = GraceState.parse("2026-12-01|1|${1_000_000 + 2 * MIN}")
        assertEquals(GraceInput(true, 1), old.input(1_000_000 + MIN, "2026-12-01", "com.b"))
    }

    @Test fun graceSurvivesSerializationAndIgnoresGarbage() {
        val s = GraceState("2026-12-01", 1, 123_456L, "com.jeu", BlockReason.LIMIT_CATEGORY)
        assertEquals("2026-12-01|1|123456|com.jeu|LIMIT_CATEGORY", s.serialize())
        assertEquals(s, GraceState.parse(s.serialize()))
        val noPkg = GraceState("2026-12-01", 1, 123_456L)
        assertEquals("2026-12-01|1|123456||", noPkg.serialize())
        assertEquals(noPkg, GraceState.parse(noPkg.serialize()))
        assertEquals(GraceState.NONE, GraceState.parse(GraceState.NONE.serialize()))
        // Ancien format à 3 champs (avant la mise à jour) : relu, sans appli ni motif.
        assertEquals(GraceState("2026-12-01", 1, 123_456L, null, null), GraceState.parse("2026-12-01|1|123456"))
        assertEquals(GraceState.NONE, GraceState.parse(null))
        assertEquals(GraceState.NONE, GraceState.parse("n'importe quoi"))
        assertEquals(GraceState.NONE, GraceState.parse("2026-12-01|1|123456|com.jeu"))
        assertEquals(GraceState.NONE, GraceState.parse("2026-12-01|x|123456|com.jeu|LIMIT_APP"))
        assertEquals(GraceState.NONE, GraceState.parse("2026-12-01|1|123456|com.jeu|PAS_UN_MOTIF"))
    }

    @Test fun clockSetBackDoesNotStretchGrace() {
        val s = GraceState.NONE.use(10 * 3_600_000L, "2026-12-01", 2, "com.jeu", BlockReason.LIMIT_APP)
        // Horloge reculée de deux heures : la prolongation ne dure pas deux heures.
        assertFalse(s.activeAt(8 * 3_600_000L, "2026-12-01"))
    }

    // --- Demandes -------------------------------------------------------------

    @Test fun requestIsOfferedOnlyWhenItCanHaveAnEffect() {
        assertEquals(RequestAction.EXTRA_TIME_APP, RequestAction.forReason(BlockReason.LIMIT_APP))
        assertEquals(RequestAction.EXTRA_TIME_APP, RequestAction.forReason(BlockReason.LIMIT_CATEGORY))
        assertEquals(RequestAction.EXTRA_TIME_GLOBAL, RequestAction.forReason(BlockReason.LIMIT_GLOBAL))
        assertEquals(RequestAction.APPROVE_NEW_APP, RequestAction.forReason(BlockReason.NEW_APP_PENDING))
        assertEquals(RequestAction.UNBLOCK_APP, RequestAction.forReason(BlockReason.BLOCK_APP))
        assertEquals(RequestAction.UNBLOCK_APP, RequestAction.forReason(BlockReason.BLOCK_CATEGORY))
        // Horaire, coucher, école, pause : aucune demande ne changerait rien.
        for (r in listOf(BlockReason.PAUSED, BlockReason.SCHEDULE_DOWNTIME, BlockReason.SCHEDULE_BLOCKED,
            BlockReason.OUTSIDE_ALLOWED_WINDOW, BlockReason.SCHOOL_MODE)) {
            assertNull(r.name, RequestAction.forReason(r))
        }
    }

    @Test fun ledgerShowsPendingThenAnswer() {
        val l = RequestLedger()
        assertEquals(RequestState.NONE, l.state(RequestAction.EXTRA_TIME_APP, "com.jeu", 0))
        l.add("r1", RequestAction.EXTRA_TIME_APP, "com.jeu", 1_000)
        assertEquals(RequestState.PENDING, l.state(RequestAction.EXTRA_TIME_APP, "com.jeu", 2_000))
        // Une autre appli, ou une demande d'un autre type, n'est pas concernée.
        assertEquals(RequestState.NONE, l.state(RequestAction.EXTRA_TIME_APP, "com.autre", 2_000))
        assertEquals(RequestState.NONE, l.state(RequestAction.UNBLOCK_APP, "com.jeu", 2_000))
        assertEquals(listOf("r1"), l.pendingIds())

        assertFalse(l.update("r1", "pending", 3_000))
        assertTrue("acceptée → resynchroniser", l.update("r1", "approved", 4_000))
        assertEquals(RequestState.APPROVED, l.state(RequestAction.EXTRA_TIME_APP, "com.jeu", 5_000))
        assertTrue(l.pendingIds().isEmpty())
        // « Acceptée » ne reste affichée que le temps de la resynchronisation.
        assertEquals(RequestState.NONE, l.state(RequestAction.EXTRA_TIME_APP, "com.jeu", 4_000 + RequestLedger.APPROVED_SHOWN_MS))
    }

    @Test fun deniedRequestIsShownThenCanBeAskedAgain() {
        val l = RequestLedger()
        l.add("r1", RequestAction.EXTRA_TIME_GLOBAL, "com.jeu", 0)
        // Demande « pour tout » : la même, quelle que soit l'appli recouverte.
        assertEquals(RequestState.PENDING, l.state(RequestAction.EXTRA_TIME_GLOBAL, "com.autre", 10))
        assertFalse(l.update("r1", "denied", 1_000))
        assertEquals(RequestState.DENIED, l.state(RequestAction.EXTRA_TIME_GLOBAL, null, 2_000))
        val later = 1_000 + RequestLedger.DENIED_COOLDOWN_MS
        assertEquals(RequestState.NONE, l.state(RequestAction.EXTRA_TIME_GLOBAL, null, later))
        l.prune(later)
        assertTrue(l.all().isEmpty())
    }

    @Test fun cancelledOrUnknownRequestIsForgotten() {
        val l = RequestLedger()
        l.add("r1", RequestAction.APPROVE_NEW_APP, "com.nouvelle", 0)
        assertFalse(l.update("r1", "cancelled", 10))
        assertEquals(RequestState.NONE, l.state(RequestAction.APPROVE_NEW_APP, "com.nouvelle", 20))
        assertFalse(l.update("inconnue", "approved", 10))
    }

    @Test fun ledgerSurvivesSerialization() {
        val l = RequestLedger()
        l.add("r1", RequestAction.EXTRA_TIME_APP, "com.jeu", 1_000)
        l.add("r2", RequestAction.EXTRA_TIME_GLOBAL, "com.jeu", 2_000)
        l.update("r2", "denied", 3_000)
        val back = RequestLedger.parse(l.serialize())
        assertEquals(l.all(), back.all())
        assertTrue(RequestLedger.parse(null).all().isEmpty())
        assertTrue(RequestLedger.parse("abîmé|x").all().isEmpty())
    }

    // --- Écran de pause -------------------------------------------------------

    @Test fun pauseScreenShowsReasonDetailAndOnlyUsefulButtons() {
        val ledger = RequestLedger()
        assertNull(PauseScreenModel.of("com.jeu", "Jeu", Decision.ALLOW, ledger, 0))

        val limit = Decision(true, BlockReason.LIMIT_APP, limitMinutes = 30, graceMinutes = 2)
        val m = PauseScreenModel.of("com.jeu", "Jeu", limit, ledger, 0)!!
        assertEquals(BlockReason.LIMIT_APP, m.reason)
        assertEquals(30, m.limitMinutes)
        assertEquals(2, m.graceMinutes)
        assertEquals(RequestAction.EXTRA_TIME_APP, m.request)
        assertTrue(m.canRequest)

        val bedtime = Decision(true, BlockReason.SCHEDULE_DOWNTIME, untilMinuteOfDay = 7 * 60)
        val b = PauseScreenModel.of("com.jeu", "Jeu", bedtime, ledger, 0)!!
        assertEquals(7 * 60, b.untilMinuteOfDay)
        assertNull(b.request)
        assertFalse(b.canRequest)
        assertNull(b.graceMinutes)
    }

    @Test fun pauseScreenTellsWhereTheRequestStands() {
        val ledger = RequestLedger()
        val d = Decision(true, BlockReason.NEW_APP_PENDING)
        ledger.add("r1", RequestAction.APPROVE_NEW_APP, "com.nouvelle", 0)
        val pending = PauseScreenModel.of("com.nouvelle", null, d, ledger, 1_000)!!
        assertEquals(RequestState.PENDING, pending.requestState)
        assertFalse("pas de demande en double", pending.canRequest)
        ledger.update("r1", "denied", 2_000)
        assertEquals(RequestState.DENIED, PauseScreenModel.of("com.nouvelle", null, d, ledger, 3_000)!!.requestState)
    }

    // --- Avertissements -------------------------------------------------------

    @Test fun warnsAtFiveMinutesThenOneMinuteOnce() {
        val warned = HashSet<String>()
        fun at(remainingMin: Double): UpcomingWarning? {
            val d = Decision(false, BlockReason.ALLOWED, remainingMs = (remainingMin * MIN).toLong(), remainingReason = BlockReason.LIMIT_GLOBAL)
            return UpcomingWarning.due("com.jeu", d, warned)?.also { warned += it.key("com.jeu") }
        }
        assertNull(at(12.0))
        assertEquals(UpcomingWarning(BlockReason.LIMIT_GLOBAL, 5, 5), at(5.0))
        assertNull("une seule fois par seuil", at(4.0))
        assertEquals(UpcomingWarning(BlockReason.LIMIT_GLOBAL, 1, 1), at(1.0))
        assertNull(at(0.5))
    }

    @Test fun consultationSansConsommerLesDeuxSeuils() {
        val app = "fr.exemple.jeu"
        fun due(ms: Long) = UpcomingWarning.due(app, Decision(false, BlockReason.ALLOWED,
            remainingMs = ms, remainingReason = BlockReason.LIMIT_APP), emptySet())
        assertNull(due(5 * MIN + 1))
        assertEquals(5, due(5 * MIN)?.minutes)
        assertEquals(1, due(MIN)?.minutes)
        assertEquals(1, due(MIN)?.minutes)
        assertNull(due(0))
    }

    @Test fun warningShowsTheTimeActuallyLeftNotTheThreshold() {
        // Avant : « il te reste 5 minutes » alors qu'il en restait 2 min 30.
        fun due(ms: Long) = UpcomingWarning.due(
            "com.jeu", Decision(false, BlockReason.ALLOWED, remainingMs = ms, remainingReason = BlockReason.LIMIT_APP), emptySet(),
        )!!
        val w = due(2 * MIN + 30_000)
        assertEquals(5, w.minutes)
        assertEquals(3, w.shownMinutes)
        // La clé (une notification par seuil) dépend du seuil, pas du temps affiché.
        assertEquals("LIMIT_APP|5|com.jeu", w.key("com.jeu"))
        assertEquals(UpcomingWarning(BlockReason.LIMIT_APP, 5, 5), due(4 * MIN + 1_000))
        assertEquals(UpcomingWarning(BlockReason.LIMIT_APP, 5, 5), due(5 * MIN))
        assertEquals(UpcomingWarning(BlockReason.LIMIT_APP, 1, 1), due(20_000))
        assertEquals(UpcomingWarning(BlockReason.LIMIT_APP, 1, 1), due(MIN))
        assertEquals(UpcomingWarning(BlockReason.LIMIT_APP, 5, 2), due(MIN + 1))
    }

    @Test fun scheduleWarningGivesTheStartTime() {
        // Horaire à 20:30 vu à 20:26 : « à 20:30 », 4 minutes au plus.
        val d = Decision(
            false, BlockReason.ALLOWED,
            scheduleInMinutes = 4, scheduleReason = BlockReason.SCHEDULE_DOWNTIME, scheduleStartMinuteOfDay = 20 * 60 + 30,
        )
        val w = UpcomingWarning.due("com.jeu", d, emptySet())!!
        assertEquals(UpcomingWarning(BlockReason.SCHEDULE_DOWNTIME, 5, 4, 20 * 60 + 30), w)
        assertEquals("SCHEDULE_DOWNTIME|5", w.key("com.jeu"))
        val last = d.copy(scheduleInMinutes = 1)
        assertEquals(UpcomingWarning(BlockReason.SCHEDULE_DOWNTIME, 1, 1, 20 * 60 + 30), UpcomingWarning.due("com.jeu", last, emptySet()))
    }

    @Test fun warnsBeforeAScheduleAndNeverWhenBlockedOrInGrace() {
        val sched = Decision(
            false, BlockReason.ALLOWED,
            scheduleInMinutes = 5, scheduleReason = BlockReason.SCHEDULE_DOWNTIME, scheduleStartMinuteOfDay = 21 * 60,
        )
        assertEquals(UpcomingWarning(BlockReason.SCHEDULE_DOWNTIME, 5, 5, 21 * 60), UpcomingWarning.due("com.jeu", sched, emptySet()))
        assertNull(UpcomingWarning.due("com.jeu", Decision(true, BlockReason.LIMIT_APP), emptySet()))
        val grace = Decision(false, BlockReason.ALLOWED, inGrace = true)
        assertNull(UpcomingWarning.due("com.jeu", grace, emptySet()))
    }

    @Test fun warningIsRearmedAfterABonus() {
        val w = UpcomingWarning(BlockReason.LIMIT_APP, 5, 3)
        val still = Decision(false, BlockReason.ALLOWED, remainingMs = 3 * MIN, remainingReason = BlockReason.LIMIT_APP)
        val bonus = Decision(false, BlockReason.ALLOWED, remainingMs = 18 * MIN, remainingReason = BlockReason.LIMIT_APP)
        assertFalse(w.rearmed("com.jeu", still))
        assertTrue(w.rearmed("com.jeu", bonus))
        val s = UpcomingWarning(BlockReason.SCHEDULE_DOWNTIME, 5, 5, 21 * 60)
        assertFalse(s.rearmed("com.jeu", Decision(false, BlockReason.ALLOWED, scheduleInMinutes = 3, scheduleReason = BlockReason.SCHEDULE_DOWNTIME)))
        assertTrue(s.rearmed("com.jeu", Decision.ALLOW))
    }

    @Test fun yesterdaysBonusLeftInTheCacheIsIgnored() {
        val midnight = 1_000_000L
        val r = RuleSet(null, emptyMap(), emptyList(), emptyList(), listOf(
            TimeGrantData(15, null, createdAtMs = midnight - 1),      // veille
            TimeGrantData(10, "com.jeu", createdAtMs = midnight + 5), // aujourd'hui
            TimeGrantData(5, null),                                   // ancien cache sans date : conservé
        ))
        assertEquals(listOf(10, 5), r.forDay(midnight).grantsToday.map { it.bonusMinutes })
        assertEquals(3, r.forDay(midnight - 10).grantsToday.size)
    }

    @Test fun anAppAllowedForTodayReplacesItsRuleUntilMidnightOnly() {
        val midnight = 1_000_000L
        val r = RuleSet(
            null, emptyMap(),
            listOf(AppRuleData("package", "com.jeu", "block", null), AppRuleData("category", "game", "block", null)),
            emptyList(),
            listOf(TimeGrantData(0, null, createdAtMs = midnight + 5, allowPackage = "com.jeu")),
        )
        val today = r.forDay(midnight)
        assertEquals("allow", PolicyEngine.appRuleFor(today, "com.jeu")?.action)
        assertEquals("sa catégorie reste bloquée pour les autres", "block", PolicyEngine.categoryRuleFor(today, "game")?.action)
        assertEquals("idempotent", today, today.forDay(midnight))
        // Lendemain, téléphone resté hors ligne : la règle durable reprend toute seule.
        val tomorrow = r.forDay(midnight + 86_400_000L)
        assertEquals("block", PolicyEngine.appRuleFor(tomorrow, "com.jeu")?.action)
        assertTrue(tomorrow.grantsToday.isEmpty())
    }

    @Test fun noteFacultativeDansLesReglesEtLesAnciensCaches() {
        val json = org.json.JSONObject("""{"appRules":[
            {"target_type":"category","target_value":"game","action":"limit","daily_limit_minutes":30,"parent_note":"Après le repas"},
            {"target_type":"package","target_value":"fr.exemple.jeu","action":"block"},
            {"target_type":"package","target_value":"fr.exemple.dessin","action":"always_allow","parent_note":null}]}""")
        val rules = PolicyClient.parseRuleSet(json)
        assertEquals(listOf("Après le repas", null, null), rules.appRules.map { it.parentNote })
        val ui = fr.controleparental.child.ui.model.RulesSummary.of(rules, { null }, null)
        assertEquals("Après le repas", (ui.apps.first().detail as fr.controleparental.child.ui.model.UiText.Res).args.single())
        assertNull(ui.apps.last().detail)
        assertNull(ui.alwaysAllowed.single().detail)
    }

    @Test fun laFelicitationEstAllumeeSaufChoixContraireDuParent() {
        fun choix(politique: String) =
            PolicyClient.parseRuleSet(org.json.JSONObject("""{"policy":$politique}""")).policy!!.finishPraise
        assertTrue("serveur d'avant 0120", choix("{}"))
        assertTrue(choix("""{"finish_praise":null}"""))
        assertTrue(choix("""{"finish_praise":true}"""))
        assertFalse(choix("""{"finish_praise":false}"""))
    }

    @Test fun anAppAllowedForTodayIsParsedAndAddsNoTime() {
        val json = org.json.JSONObject("""{"grants":[
            {"bonus_minutes":0,"scope_package":null,"allow_package":"com.jeu","created_at":"2026-12-01T10:00:00+00:00"},
            {"bonus_minutes":5,"scope_package":null,"allow_package":null}]}""")
        val rules = PolicyClient.parseRuleSet(json)
        assertEquals(listOf("com.jeu", null), rules.grantsToday.map { it.allowPackage })
        assertEquals(5, rules.grantsToday.sumOf { it.bonusMinutes })
    }

    @Test fun grantCreationDateIsParsedFromTheServerFormat() {
        val json = org.json.JSONObject("""{"grants":[
            {"bonus_minutes":15,"scope_package":null,"created_at":"2026-12-01T10:00:00.123456+00:00"},
            {"bonus_minutes":5,"scope_package":"com.jeu"}]}""")
        val grants = PolicyClient.parseRuleSet(json).grantsToday
        assertEquals(java.time.Instant.parse("2026-12-01T10:00:00.123456Z").toEpochMilli(), grants[0].createdAtMs)
        assertNull(grants[0].scopePackage)
        assertNull(grants[1].createdAtMs)
        assertEquals("com.jeu", grants[1].scopePackage)
    }

    // --- Nouvelles applis ----------------------------------------------------

    @Test fun baselineIsNeverFrozenFromAnEmptyInventory() {
        assertNull(ApprovedApps.merge(null, emptySet(), emptySet()))
        assertEquals(setOf("a", "b"), ApprovedApps.merge(null, setOf("a"), setOf("b")))
    }

    @Test fun parentValidationIsAddedToTheBaseline() {
        assertEquals(setOf("a", "nouvelle"), ApprovedApps.merge(setOf("a"), setOf("a", "nouvelle", "autre"), setOf("nouvelle")))
        // Rien de neuf : rien à écrire. Une appli installée depuis n'entre pas seule dans la base.
        assertNull(ApprovedApps.merge(setOf("a"), setOf("a", "autre"), emptySet()))
    }

    @Test fun onlyUserInstalledLaunchableAppsCanBeNew() {
        val base = setOf("a")
        assertEquals(base, ApprovedApps.baselineFor(base, launchable = true, system = false))
        assertNull("composant sans icône (lanceur, service système)", ApprovedApps.baselineFor(base, launchable = false, system = false))
        assertNull("appli du système", ApprovedApps.baselineFor(base, launchable = true, system = true))
        assertNull(ApprovedApps.baselineFor(null, launchable = true, system = false))
    }
}
