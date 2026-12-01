package fr.controleparental.child.enforce

import fr.controleparental.child.data.CollectionWindows
import fr.controleparental.child.enforce.ForegroundTracker.Event
import fr.controleparental.child.enforce.ForegroundTracker.Type
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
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
        assertEquals(enrolledAt, CollectionWindows.quotaFloor(enrolledAt = enrolledAt, now = enrolledAt))
        assertEquals(enrolledAt, CollectionWindows.quotaFloor(enrolledAt = enrolledAt, now = D0 + 15 * HOUR))
        assertEquals(0L, CollectionWindows.quotaFloor(enrolledAt = enrolledAt, now = enrolledAt - 1))
        assertEquals(0L, CollectionWindows.quotaFloor(enrolledAt = 0L, now = D0))   // date d'appairage inconnue
    }

    @Test fun countFromIsMidnightOrTheEnrollment() {
        val enrolledAt = D0 + 9 * HOUR
        // Appairé ce matin : on compte depuis l'appairage.
        assertEquals(enrolledAt, CollectionWindows.quotaCountFrom(dayStart = D0, enrolledAt = enrolledAt, now = D0 + 15 * HOUR))
        // Appairé hier : depuis minuit.
        assertEquals(D0 + DAY, CollectionWindows.quotaCountFrom(dayStart = D0 + DAY, enrolledAt = enrolledAt, now = D0 + DAY + 15 * HOUR))
    }

    @Test fun clockSetBackBeforeEnrollmentStillCountsFromMidnight() {
        val enrolledAt = D0 + 9 * HOUR
        // L'enfant recule la date de deux jours : il est « 15 h » le jour D0 − 2.
        val fakeDay = D0 - 2 * DAY
        val now = fakeDay + 15 * HOUR
        assertEquals(fakeDay, CollectionWindows.quotaCountFrom(dayStart = fakeDay, enrolledAt = enrolledAt, now = now))

        val events = listOf(ForegroundTracker.Event(ForegroundTracker.Type.RESUMED, GAME, "Main", fakeDay + 14 * HOUR))
        // Avant : maxOf(minuit, appairage) = un plancher dans le FUTUR → usage toujours nul.
        val before = ForegroundTracker().apply { reset(maxOf(fakeDay, enrolledAt)); apply(events) }
        assertNull(before.usageSnapshot(now)[GAME])
        val after = ForegroundTracker().apply { reset(CollectionWindows.quotaCountFrom(fakeDay, enrolledAt, now)); apply(events) }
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

    // --- V5 : changement de fuseau ou d'heure, et temps compté ---------------------

    private val HOME = "com.exemple.accueil"
    private val paris = ZoneId.of("Europe/Paris")
    private val at8 = ZonedDateTime.of(2026, 12, 1, 8, 0, 0, 0, paris).toInstant().toEpochMilli()
    private val enrolledLongAgo = at8 - 30 * DAY

    private fun resumed(pkg: String, ts: Long) = Event(Type.RESUMED, pkg, "Main", ts)
    private fun paused(pkg: String, ts: Long) = Event(Type.PAUSED, pkg, "Main", ts)

    /** Partie de 08:00 à 08:40 (heure de Paris), puis l'écran d'accueil. */
    private val morning = listOf(resumed(GAME, at8), paused(GAME, at8 + 40 * MIN), resumed(HOME, at8 + 40 * MIN))

    private fun dayStart(now: Long, z: ZoneId) =
        Instant.ofEpochMilli(now).atZone(z).toLocalDate().atStartOfDay(z).toInstant().toEpochMilli()

    /**
     * Ce que fait la reconstruction (EnforcementManager.rebuild) quand l'horloge
     * indique [now] dans le fuseau [z] : remise à zéro au minuit local, puis rejeu de
     * ce que le système renvoie sur [now − 24 h, now].
     */
    private fun rebuilt(history: List<Event>, now: Long, z: ZoneId) = ForegroundTracker().apply {
        val window = now - DAY
        reset(CollectionWindows.quotaCountFrom(dayStart(now, z), enrolledLongAgo, now))
        apply(history.filter { it.ts in window..now }, window)
    }

    /**
     * LIMITE CONNUE, figée ici volontairement — PAS un comportement souhaité.
     * Le « jour » suit le fuseau du téléphone. Un fuseau dont le minuit local tombe
     * APRÈS l'usage déjà fait (Los Angeles : il y est 01:00 quand il est 10:00 à
     * Paris, même date) fait repartir de zéro la reconstruction tant que le fuseau
     * reste faux. Rien n'est effacé pour autant : au retour au bon fuseau, la
     * reconstruction retrouve tout l'usage, y compris celui fait entre-temps.
     * Assumé en mode Standard : seul le mode Renforcé (DISALLOW_CONFIG_DATE_TIME)
     * empêche de changer de fuseau. Si ce test casse, la limite a changé : mettre à
     * jour docs/06 (§2.7) en conséquence.
     */
    @Test fun timeZoneWhoseMidnightFollowsTheUsageRestartsTheDayIsAKnownLimit() {
        val losAngeles = ZoneId.of("America/Los_Angeles")
        val now = at8 + 2 * HOUR                       // 10:00 à Paris = 01:00 à Los Angeles
        assertEquals(40 * MIN, rebuilt(morning, now, paris).usageSnapshot(now)[GAME])

        // Fuseau changé : le jour « commence » à 09:00 (heure de Paris), après la partie.
        assertTrue(dayStart(now, losAngeles) > at8 + 40 * MIN)
        assertNull("partie du matin ignorée tant que le fuseau reste faux",
            rebuilt(morning, now, losAngeles).usageSnapshot(now)[GAME])
        // Nouvelle partie de 30 min sous le faux fuseau : seule elle compte.
        val later = morning + listOf(resumed(GAME, now), paused(GAME, now + 30 * MIN), resumed(HOME, now + 30 * MIN))
        val stillWrong = now + HOUR
        assertEquals(30 * MIN, rebuilt(later, stillWrong, losAngeles).usageSnapshot(stillWrong)[GAME])

        // Retour au bon fuseau : tout l'usage du jour est retrouvé.
        assertEquals(70 * MIN, rebuilt(later, stillWrong, paris).usageSnapshot(stillWrong)[GAME])
    }

    @Test fun changingTheTimeInTheSameZoneChangesNothingToTheTimeCounted() {
        // Même fuseau, même date : le début du jour ne bouge pas, la reconstruction
        // retrouve le même usage, que le système laisse son historique tel quel ou le
        // décale de la valeur du saut (voir ClockWatch).
        val now = at8 + 2 * HOUR                       // 10:00
        val reference = rebuilt(morning, now, paris).usageSnapshot(now)[GAME]
        assertEquals(40 * MIN, reference)
        for (jump in listOf(3 * HOUR, 13 * HOUR, -HOUR, -75 * MIN)) {   // 13:00, 23:00, 09:00, 08:45
            val moved = now + jump
            assertEquals("même jour", dayStart(now, paris), dayStart(moved, paris))
            val shifted = morning.map { it.copy(ts = it.ts + jump) }
            assertEquals("historique tel quel, saut de $jump ms", reference, rebuilt(morning, moved, paris).usageSnapshot(moved)[GAME])
            assertEquals("historique décalé, saut de $jump ms", reference, rebuilt(shifted, moved, paris).usageSnapshot(moved)[GAME])
        }
    }
}
