package fr.controleparental.child.ui

import fr.controleparental.child.enforce.AccessPolicyData
import fr.controleparental.child.enforce.RuleSet
import fr.controleparental.child.enforce.ScheduleData
import fr.controleparental.child.enforce.ScheduleWindowData
import fr.controleparental.child.enforce.TimeGrantData
import fr.controleparental.child.enforce.TodayStatus
import fr.controleparental.child.ui.model.TodaySummary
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
