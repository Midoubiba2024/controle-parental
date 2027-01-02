package fr.controleparental.child.ui

import fr.controleparental.child.enforce.AccessPolicyData
import fr.controleparental.child.enforce.BlockReason
import fr.controleparental.child.enforce.Decision
import fr.controleparental.child.enforce.RuleSet
import fr.controleparental.child.enforce.ScheduleData
import fr.controleparental.child.enforce.ScheduleWindowData
import fr.controleparental.child.enforce.TimeGrantData
import fr.controleparental.child.enforce.TodayStatus
import fr.controleparental.child.ui.model.ExpectedArrival
import fr.controleparental.child.ui.model.TodaySummary
import fr.controleparental.child.ui.model.RulesSummary
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.R
import fr.controleparental.child.ui.theme.HomeSky
import fr.controleparental.child.ui.components.litPetals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * LOT 16 — « Aujourd'hui » sur l'accueil : l'anneau n'apparaît que si une limite existe
 * ET que le moteur de règles a calculé le temps utilisé aujourd'hui (jamais de chiffre
 * supposé) ; la prochaine pause est celle du soir.
 */
class TodaySummaryTest {

    private val zone = ZoneId.of("Europe/Paris")
    // Mardi 8 décembre 2026, 18 h 00 (heure de Paris).
    private val now = LocalDateTime.of(2026, 12, 8, 18, 0).atZone(zone).toInstant().toEpochMilli()
    private val dayStart = LocalDateTime.of(2026, 12, 8, 0, 0).atZone(zone).toInstant().toEpochMilli()

    private fun policy(limit: Int?) = AccessPolicyData(
        enforcementMode = "standard", dailyLimitMinutes = limit, graceEnabled = false, graceMinutes = 0, graceUsesPerDay = 0,
        blockNewApps = false, maxContentRating = null, lockSystemSettings = false, vacationFrom = null, vacationUntil = null,
    )

    private val tousLesJours = 0b1111111
    private fun rules(limit: Int?, vararg windows: ScheduleWindowData, grants: List<TimeGrantData> = emptyList()) = RuleSet(
        policy = policy(limit), weekdayLimits = emptyMap(), appRules = emptyList(),
        schedules = if (windows.isEmpty()) emptyList() else listOf(ScheduleData("s1", "downtime", windows.toList())),
        grantsToday = grants,
    )

    private fun snapshot(usedMinutes: Int, limit: Int?, at: Long = now - 60_000L, day: Long = dayStart) =
        TodayStatus.Snapshot(usedMs = usedMinutes * 60_000L, limitMinutes = limit, atWallMs = at, dayStartMs = day)

    @Test fun seulUnVerdictRecentDuMoteurPourLeJourEstAffiche() {
        val app = TodayStatus.App("fr.exemple.jeu", "Jeu fictif", true)
        val play = TodayStatus.Play(app, fr.controleparental.child.enforce.Decision.ALLOW)
        val snap = snapshot(0, 60, now).copy(play = play)
        assertEquals(play, TodaySummary.of(rules(60), snap, now, zone).play)
        assertNull(TodaySummary.of(null, snap, now, zone).play)
        assertNull(TodaySummary.of(rules(60), snap, now + 60_000, zone).play)
        assertNull(TodaySummary.of(rules(60), snap.copy(dayStartMs = 0), now, zone).play)
        assertNull(TodaySummary.of(rules(60), null, now, zone).play)
    }

    @Test fun verdictStableChaqueSecondePendantCinqMinutes() {
        val app = TodayStatus.App("fr.exemple.jeu", "Jeu fictif", true)
        val rules = rules(60)
        for (decision in listOf(Decision.ALLOW, Decision(true, BlockReason.BLOCK_APP))) {
            val play = TodayStatus.Play(app, decision)
            // Écran toutes les 20 s, moteur toutes les 15 s, dans les deux ordres à chaque minute.
            for (retardEcran in listOf(0, 1)) {
                var ecran = now
                var moteur = now
                for (seconde in 0..300) {
                    if (seconde % 20 == retardEcran) ecran = now + seconde * 1000L
                    if (seconde % 15 == 1 - retardEcran) moteur = now + seconde * 1000L
                    val snap = snapshot(0, 60, moteur).copy(play = play)
                    assertEquals("seconde $seconde, retard écran $retardEcran", play,
                        TodaySummary.of(rules, snap, ecran, zone).play)
                }
            }
        }
    }

    @Test fun uneDecisionExpireAuChangementAnnonceOuSiLeMoteurNePubliePlus() {
        val app = TodayStatus.App("fr.exemple.jeu", "Jeu fictif", true)
        fun verdict(d: Decision, moteur: Long, ecran: Long) =
            TodaySummary.of(rules(60), snapshot(0, 60, moteur).copy(play = TodayStatus.Play(app, d)), ecran, zone).play
        val limite = 18 * 60
        val avant = now - 1_000
        for (d in listOf(
            Decision.ALLOW.copy(scheduleInMinutes = 1, scheduleStartMinuteOfDay = limite),
            Decision(true, BlockReason.SCHEDULE_DOWNTIME, untilMinuteOfDay = limite),
            Decision(true, BlockReason.PAUSED, pauseEndMinute = limite),
        )) {
            assertEquals(d, verdict(d, avant, avant)?.decision)
            assertNull(verdict(d, avant, now))
        }
        val pause = Decision(true, BlockReason.PAUSED, pauseEndMinute = limite, pauseEndMs = now + 5_000)
        assertEquals(pause, verdict(pause, avant, now)?.decision)
        assertNull(verdict(pause, now, now + 5_000))
        assertEquals(Decision.ALLOW, verdict(Decision.ALLOW, now, avant)?.decision)
        assertNull(verdict(Decision.ALLOW, now, now + 30_000))
        assertNull(verdict(Decision.ALLOW, now + 30_000, now))
    }

    @Test fun uneLongueLectureNePerdAucuneRegle() {
        val text = "Jeux. Limite de 30 minutes. ".repeat(200)
        val parts = fr.controleparental.child.attention.MessageReader.pieces(text, 4000)
        assertEquals(text, parts.joinToString(""))
        assertEquals(true, parts.all { it.length <= 4000 })
    }

    @Test fun laVoixNeLitQueLeJourChoisiEtLaFinDeLaNuitPrecedente() {
        val date = java.time.LocalDate.of(2026, 12, 8)
        val r = rules(60, ScheduleWindowData(2, 1200, 420), ScheduleWindowData(8, 600, 660))
            .copy(weekdayLimits = mapOf(2 to 30))
        val reading = RulesSummary.of(r, { null }, null, date).reading
        val days = reading.filterIsInstance<UiText.Joined>().flatMap { it.parts }.filterIsInstance<UiText.DayName>()
        assertEquals(listOf(UiText.DayName(2)), days)
        assertEquals(1, reading.count { it is UiText.Res && it.id == R.string.rules_read_end })
        assertEquals(0, reading.count { it is UiText.Res && it.id == R.string.rules_read_window })
        assertEquals(true, RulesSummary.of(null, { null }, null, date).reading.isEmpty())
    }

    @Test fun finirSeulementSiLeTempsRestantEstConnuEtPositif() {
        val today = TodaySummary.of(rules(60), snapshot(30, 60), now, zone)
        assertEquals(true, TodaySummary.canFinish(today))
        assertEquals(false, TodaySummary.canFinish(today.copy(remainingMinutes = 0)))
        assertEquals(false, TodaySummary.canFinish(today.copy(remainingMinutes = null)))
        val app = TodayStatus.App("fr.exemple.jeu", "Jeu fictif", true)
        val blocked = fr.controleparental.child.enforce.Decision(true, fr.controleparental.child.enforce.BlockReason.BLOCK_APP)
        assertEquals(false, TodaySummary.canFinish(today.copy(play = TodayStatus.Play(app, blocked))))
    }

    @Test fun attentesDeParisDuJourSansSupposerLaPosition() {
        val school = ExpectedArrival("École", 8 * 60, 62)
        val home = ExpectedArrival("Maison", 17 * 60, 4)
        val items = listOf(home, school, home.copy(days = null), home.copy(days = 1))
        assertEquals(listOf(school, home), ExpectedArrival.upcoming(items, dayStart, true, null, zone))
        assertEquals(listOf(home), ExpectedArrival.upcoming(items, now - 3_600_000L, true, null, zone))
        assertEquals(emptyList<ExpectedArrival>(), ExpectedArrival.upcoming(items, now, true, null))
        assertEquals(emptyList<ExpectedArrival>(), ExpectedArrival.upcoming(items, dayStart, false, null))
        val vacation = policy(null).copy(vacationFrom = "2026-12-01", vacationUntil = "2026-12-08")
        assertEquals(emptyList<ExpectedArrival>(), ExpectedArrival.upcoming(items, dayStart, true, vacation))
    }

    @Test fun precisionDeParisSeulementSiLHeureDiffereAuRendezVous() {
        val home = ExpectedArrival("Maison", 17 * 60, 127)
        fun affiche(zoneId: String, debut: Long = dayStart) =
            ExpectedArrival.upcoming(listOf(home), debut, true, null, ZoneId.of(zoneId)).single().showParisTime
        assertEquals(false, affiche("Europe/Paris"))
        assertEquals(false, affiche("Europe/Brussels"))
        assertEquals(true, affiche("Europe/London"))
        // À minuit le décalage est encore +01, mais à 17 h Paris est passé à +02.
        val printemps = java.time.LocalDate.of(2026, 3, 29).atStartOfDay(zone).toInstant().toEpochMilli()
        assertEquals(true, affiche("+01:00", printemps))
    }

    @Test fun quatreCielsEtCoucherDuParent() {
        val early = rules(null, ScheduleWindowData(tousLesJours, 20 * 60, 23 * 60))
        fun sky(h: Int, m: Int = 0, r: RuleSet? = early) =
            HomeSky.of(TodaySummary.of(r, null, dayStart + (60 * h + m) * 60_000L, zone))
        assertEquals(HomeSky.NIGHT, sky(5, 59))
        assertEquals(HomeSky.MORNING, sky(6))
        assertEquals(HomeSky.DAY, sky(10))
        assertEquals(HomeSky.SUNSET, sky(17, 30))
        assertEquals(HomeSky.NIGHT, sky(19, 15))
        assertEquals(HomeSky.NIGHT, sky(20, 1))
        assertEquals(HomeSky.SUNSET, sky(19, 15, null))
        assertEquals(HomeSky.NIGHT, sky(20, 15, null))
    }

    @Test fun douziemesDeLaRosace() {
        for (i in 0..12) assertEquals(i, litPetals(i / 12f))
        assertEquals(1, litPetals(1f / 120f))
        assertEquals(8, litPetals(75f / 120f))
    }

    @Test fun sansLimitePasDAnneau() {
        val t = TodaySummary.of(rules(null), snapshot(30, null), now, zone)
        assertNull(t.limitMinutes)
        assertNull(t.remainingMinutes)
        assertNull(TodaySummary.ringFraction(t))
    }

    @Test fun limiteEtCalculRecentAnneauExact() {
        val t = TodaySummary.of(rules(120), snapshot(45, 120), now, zone)
        assertEquals(120, t.limitMinutes)
        assertEquals(75, t.remainingMinutes)
        assertEquals(75f / 120f, TodaySummary.ringFraction(t)!!, 0.001f)
    }

    @Test fun vacancesLeCoucherResteSaufSiLesParentsLeSuspendent() {
        val coucher = ScheduleData("s1", "downtime", listOf(ScheduleWindowData(tousLesJours, 21 * 60, 23 * 60)))
        val ecole = ScheduleData("s2", "school", listOf(ScheduleWindowData(tousLesJours, 8 * 60, 16 * 60)))
        fun regles(garde: Boolean) = RuleSet(
            policy(null).copy(vacationFrom = "2026-12-01", vacationUntil = "2026-12-08", vacationKeepBedtime = garde),
            emptyMap(), emptyList(), listOf(coucher, ecole), emptyList(),
        )
        assertEquals(listOf("downtime"), regles(true).forVacation("2026-12-08").schedules.map { it.kind })
        assertEquals(emptyList<String>(), regles(false).forVacation("2026-12-08").schedules.map { it.kind })
        assertEquals("vacances finies", 2, regles(false).forVacation("2026-12-09").schedules.size)
        assertEquals("pas encore commencées", 2, regles(false).forVacation("2026-11-30").schedules.size)
        assertEquals(21 * 60, TodaySummary.of(regles(true), null, now, zone).nextPauseMinuteOfDay)
        assertNull(TodaySummary.of(regles(false), null, now, zone).bedtime)
        assertNull("coucher suspendu : pas annoncé", TodaySummary.of(regles(false), null, now, zone).nextPauseMinuteOfDay)
    }

    @Test fun tempsPasseSurLAutreAppareilDitALEnfant() {
        val avec = TodaySummary.of(rules(120), snapshot(45, 120).copy(othersMs = 25 * 60_000L), now, zone)
        assertEquals(75, avec.remainingMinutes)
        assertEquals(25, avec.otherDevicesMinutes)
        assertNull("un seul appareil : rien à dire", TodaySummary.of(rules(120), snapshot(45, 120), now, zone).otherDevicesMinutes)
        val vieux = snapshot(45, 120, at = now - TodaySummary.FRESH_MS - 1).copy(othersMs = 25 * 60_000L)
        assertNull("calcul trop ancien", TodaySummary.of(rules(120), vieux, now, zone).otherDevicesMinutes)
    }

    @Test fun calculTropAncienOuDHierPasDAnneauMaisLaLimite() {
        val vieux = TodaySummary.of(rules(120), snapshot(45, 120, at = now - TodaySummary.FRESH_MS - 1), now, zone)
        assertEquals(120, vieux.limitMinutes)
        assertNull("calcul trop ancien : pas de temps restant supposé", vieux.remainingMinutes)
        val hier = TodaySummary.of(rules(120), snapshot(45, 120, day = dayStart - 86_400_000L), now, zone)
        assertNull(hier.remainingMinutes)
        val rien = TodaySummary.of(rules(120), null, now, zone)
        assertEquals(120, rien.limitMinutes)
        assertNull(rien.remainingMinutes)
    }

    @Test fun calculPlusRecentQueLHeureDeLEcranResteAffiche() {
        // L'écran relit l'heure toutes les 20 s, le moteur publie toutes les 15 s : pendant ce décalage,
        // le temps restant disparaissait puis revenait (signalé par un parent le 01/01/2027).
        for (avance in listOf(1L, 5_000L, 20_000L, TodaySummary.CLOCK_LAG_MS)) {
            val t = TodaySummary.of(rules(90), snapshot(32, 90, at = now + avance), now, zone)
            assertEquals("calcul en avance de $avance ms", 58, t.remainingMinutes)
        }
        val recule = TodaySummary.of(rules(90), snapshot(32, 90, at = now + TodaySummary.CLOCK_LAG_MS + 1), now, zone)
        assertNull("heure du téléphone reculée : rien de supposé", recule.remainingMinutes)
    }

    @Test fun tempsDAvantLaNouvelleInstallationDitAPart() {
        val t = TodaySummary.of(rules(120), snapshot(100, 120).copy(othersMs = 90 * 60_000L, earlierMs = 84 * 60_000L), now, zone)
        assertEquals(20, t.remainingMinutes)
        assertEquals(84, t.earlierMinutes)
        assertEquals("seulement la tablette", 6, t.otherDevicesMinutes)
        val seul = TodaySummary.of(rules(120), snapshot(100, 120).copy(othersMs = 84 * 60_000L, earlierMs = 84 * 60_000L), now, zone)
        assertNull("aucun autre appareil", seul.otherDevicesMinutes)
    }

    @Test fun limiteDuMoteurBonusCompris() {
        // Le moteur publie la limite bonus compris : c'est elle qui fait foi.
        val t = TodaySummary.of(rules(120), snapshot(130, 150), now, zone)
        assertEquals(150, t.limitMinutes)
        assertEquals(20, t.remainingMinutes)
    }

    @Test fun tempsDepasseZeroJamaisNegatif() {
        assertEquals(0, TodaySummary.of(rules(60), snapshot(90, 60), now, zone).remainingMinutes)
    }

    @Test fun prochainePauseDuSoir() {
        val r = rules(null, ScheduleWindowData(tousLesJours, 21 * 60, 7 * 60))
        assertEquals(21 * 60, TodaySummary.of(r, null, now, zone).nextPauseMinuteOfDay)
        // Pause déjà commencée plus tôt (ex. 17 h) : pas de « prochaine » aujourd'hui.
        val passee = rules(null, ScheduleWindowData(tousLesJours, 17 * 60, 7 * 60))
        assertNull(TodaySummary.of(passee, null, now, zone).nextPauseMinuteOfDay)
        // Pause seulement le week-end (dimanche = bit 0, samedi = bit 6) : rien un mardi.
        val weekend = rules(null, ScheduleWindowData(0b1000001, 21 * 60, 7 * 60))
        assertNull(TodaySummary.of(weekend, null, now, zone).nextPauseMinuteOfDay)
    }

    @Test fun reglesInconnuesRienAffirme() {
        val t = TodaySummary.of(null, null, now, zone)
        assertNull(t.limitMinutes)
        assertNull(t.nextPauseMinuteOfDay)
    }
}
