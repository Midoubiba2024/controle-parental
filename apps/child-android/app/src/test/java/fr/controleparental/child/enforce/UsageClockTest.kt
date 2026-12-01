package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 13a (K5) — Horloge réglée par l'enfant : plancher du temps compté, détection. */
class UsageClockTest {

    private val SEC = 1_000L
    private val MIN = 60_000L
    private val HOUR = 60 * MIN
    private val DAY = 24 * HOUR
    private val D0 = 1_800_000_000_000L     // un minuit (valeur arbitraire)
    private val GAME = "com.exemple.jeu"

    @Test fun floorIsTheEnrollmentUnlessTheClockIsBeforeIt() {
        val enrolledAt = D0 + 9 * HOUR
        assertEquals(enrolledAt, UsageClock.floor(now = enrolledAt, enrolledAt = enrolledAt))
        assertEquals(enrolledAt, UsageClock.floor(now = D0 + 15 * HOUR, enrolledAt = enrolledAt))
        assertEquals(0L, UsageClock.floor(now = enrolledAt - 1, enrolledAt = enrolledAt))
        assertEquals(0L, UsageClock.floor(now = D0, enrolledAt = 0L))   // date d'appairage inconnue
    }

    @Test fun countFromIsMidnightOrTheEnrollment() {
        val enrolledAt = D0 + 9 * HOUR
        // Appairé ce matin : on compte depuis l'appairage.
        assertEquals(enrolledAt, UsageClock.countFrom(dayStart = D0, now = D0 + 15 * HOUR, enrolledAt = enrolledAt))
        // Appairé hier : depuis minuit.
        assertEquals(D0 + DAY, UsageClock.countFrom(dayStart = D0 + DAY, now = D0 + DAY + 15 * HOUR, enrolledAt = enrolledAt))
    }

    @Test fun clockSetBackBeforeEnrollmentStillCountsFromMidnight() {
        val enrolledAt = D0 + 9 * HOUR
        // L'enfant recule la date de deux jours : il est « 15 h » le jour D0 − 2.
        val fakeDay = D0 - 2 * DAY
        val now = fakeDay + 15 * HOUR
        assertEquals(fakeDay, UsageClock.countFrom(dayStart = fakeDay, now = now, enrolledAt = enrolledAt))

        val events = listOf(ForegroundTracker.Event(ForegroundTracker.Type.RESUMED, GAME, "Main", fakeDay + 14 * HOUR))
        // Avant : maxOf(minuit, appairage) = un plancher dans le FUTUR → usage toujours nul.
        val before = ForegroundTracker().apply { reset(maxOf(fakeDay, enrolledAt)); apply(events) }
        assertNull(before.usageSnapshot(now)[GAME])
        val after = ForegroundTracker().apply { reset(UsageClock.countFrom(fakeDay, now, enrolledAt)); apply(events) }
        assertEquals(HOUR, after.usageSnapshot(now)[GAME])
    }

    @Test fun clockWatchIgnoresTheFirstObservationAndNormalTicks() {
        val w = ClockWatch()
        assertFalse("première observation", w.changed(D0, 10 * SEC, "Europe/Paris"))
        assertFalse("tic normal", w.changed(D0 + SEC, 11 * SEC, "Europe/Paris"))
        assertFalse("une minute plus tard", w.changed(D0 + MIN + SEC, MIN + 11 * SEC, "Europe/Paris"))
    }

    @Test fun clockWatchSeesAZoneChange() {
        val w = ClockWatch()
        w.changed(D0, 10 * SEC, "Europe/Paris")
        assertTrue(w.changed(D0 + SEC, 11 * SEC, "Pacific/Pago_Pago"))
        assertFalse("nouveau fuseau stable", w.changed(D0 + 2 * SEC, 12 * SEC, "Pacific/Pago_Pago"))
        assertTrue("retour", w.changed(D0 + 3 * SEC, 13 * SEC, "Europe/Paris"))
    }

    @Test fun clockWatchSeesTheTimeSetForwardOrBack() {
        val w = ClockWatch()
        w.changed(D0, 10 * SEC, "Europe/Paris")
        assertTrue("avancée d'une heure", w.changed(D0 + HOUR + SEC, 11 * SEC, "Europe/Paris"))
        assertFalse(w.changed(D0 + HOUR + 2 * SEC, 12 * SEC, "Europe/Paris"))
        assertTrue("reculée", w.changed(D0 - DAY, 13 * SEC, "Europe/Paris"))
    }

    @Test fun clockWatchToleratesASmallDrift() {
        val w = ClockWatch()
        w.changed(D0, 10 * SEC, "Europe/Paris")
        assertFalse("dérive de 1 s (synchro réseau)", w.changed(D0 + 2 * SEC, 11 * SEC, "Europe/Paris"))
        assertFalse("dérive inverse de 1 s", w.changed(D0 + 2 * SEC, 13 * SEC, "Europe/Paris"))
        assertFalse("pile la tolérance", ClockWatch(5 * SEC).run { changed(D0, 0, "Z"); changed(D0 + 5 * SEC, 0, "Z") })
        assertTrue("au-delà", ClockWatch(5 * SEC).run { changed(D0, 0, "Z"); changed(D0 + 5 * SEC + 1, 0, "Z") })
    }

    // --- Choix reconstruction / passage de jour / lecture incrémentale ----------

    @Test fun rebuildOnStartClockChangeOrClockSetBack() {
        val day = D0
        assertEquals(UsageClock.Refresh.REBUILD, UsageClock.refresh(false, false, D0 + HOUR, 0, day, 0))
        assertEquals("fuseau ou heure changés", UsageClock.Refresh.REBUILD,
            UsageClock.refresh(true, true, D0 + HOUR, D0 + HOUR - SEC, day, day))
        assertEquals("horloge revenue avant la dernière lecture", UsageClock.Refresh.REBUILD,
            UsageClock.refresh(true, false, D0 + HOUR - MIN, D0 + HOUR, day, day))
        // Fuseau changé ET jour apparent changé : reconstruction, jamais un passage de jour.
        assertEquals(UsageClock.Refresh.REBUILD, UsageClock.refresh(true, true, D0 + HOUR, D0 + HOUR - SEC, day + DAY, day))
    }

    @Test fun realMidnightIsARolloverThatKeepsLiveObservations() {
        // Avant (revue K5) : minuit reconstruisait et effaçait « écran éteint » observé
        // en direct (Android 8-9) → la nuit était comptée au réveil.
        assertEquals(UsageClock.Refresh.ROLLOVER, UsageClock.refresh(true, false, D0 + DAY + MIN, D0 + DAY - MIN, D0 + DAY, D0))
        assertEquals(UsageClock.Refresh.INCREMENTAL, UsageClock.refresh(true, false, D0 + HOUR + SEC, D0 + HOUR, D0, D0))
    }
}
