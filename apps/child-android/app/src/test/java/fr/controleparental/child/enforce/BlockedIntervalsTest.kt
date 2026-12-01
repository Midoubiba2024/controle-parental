package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13a (K13) — Périodes « écran de pause affiché » rejouées après une relance
 * du processus. Une période restée ouverte à la mort du processus s'arrête à son
 * dernier signe de vie : le temps entre la mort et la relance COMPTE (l'écran de
 * pause n'était plus là).
 */
class BlockedIntervalsTest {

    private val SEC = 1_000L
    private val MIN = 60_000L
    private val T0 = 1_000_000_000L
    private val GAME = "com.exemple.jeu"

    /** Jeu devant depuis T0, périodes de pause rejouées : temps compté à [now]. */
    private fun usageAfterReplay(b: BlockedIntervals, now: Long): Long? {
        val t = ForegroundTracker().apply { reset(0L) }
        t.apply(listOf(ForegroundTracker.Event(ForegroundTracker.Type.RESUMED, GAME, "Main", T0)) + b.toEvents(now))
        return t.usageSnapshot(now)[GAME]
    }

    @Test fun pauseScreenPeriodsAreReplayedAfterARestart() {
        // Ancien test d'EnforcementLogicTest, corrigé : il validait 50 min (période
        // ouverte close à la relance → les 10 min jouées après la mort disparaissaient).
        val b = BlockedIntervals()
        b.shown(T0 + 30 * MIN); b.hidden(T0 + 50 * MIN)
        b.shown(T0 + 70 * MIN)
        b.heartbeat(T0 + 70 * MIN + 30 * SEC); b.heartbeat(T0 + 71 * MIN)   // processus tué juste après
        val back = BlockedIntervals.parse(b.serialize())
        assertTrue(back.isOpen)
        // Relance 10 min après la mort : 30 jouées, 20 de pause, 20 jouées, 1 de
        // pause, puis 10 jouées sans écran de pause → comptées.
        assertEquals(30 * MIN + 20 * MIN + 10 * MIN, usageAfterReplay(back, T0 + 81 * MIN))
        // Changement de jour : seule la période ouverte reste.
        back.dropBefore(T0 + 60 * MIN)
        assertEquals(2, back.toEvents(T0 + 81 * MIN).size)
    }

    @Test fun withoutAnySignOfLifeTheOpenPeriodHasNoLength() {
        val b = BlockedIntervals()
        b.shown(T0 + 30 * MIN); b.hidden(T0 + 50 * MIN)
        b.shown(T0 + 70 * MIN)                          // processus tué juste après l'affichage
        val back = BlockedIntervals.parse(b.serialize())
        // Relance 10 min plus tard : ces 10 min ont été jouées, elles comptent.
        assertEquals(30 * MIN + 20 * MIN + 10 * MIN, usageAfterReplay(back, T0 + 80 * MIN))
        assertEquals("période ouverte de durée nulle : rien à rejouer", 2, back.toEvents(T0 + 80 * MIN).size)
    }

    @Test fun oldFormatWithoutSignOfLifeIsRead() {
        val old = "${T0 + 30 * MIN}-${T0 + 50 * MIN}|${T0 + 70 * MIN}"
        val back = BlockedIntervals.parse(old)
        assertTrue(back.isOpen)
        assertEquals(60 * MIN, usageAfterReplay(back, T0 + 80 * MIN))
        // Réécrit au nouveau format, sans rien perdre.
        assertEquals("${T0 + 30 * MIN}-${T0 + 50 * MIN}|${T0 + 70 * MIN}|0", back.serialize())
        assertEquals(BlockedIntervals.parse("${T0 + 30 * MIN}-${T0 + 50 * MIN}|0").serialize(), "${T0 + 30 * MIN}-${T0 + 50 * MIN}|0|0")
    }

    @Test fun garbageGivesNothing() {
        for (s in listOf(null, "", "abîmé", "1-2|3|4|5", "x-y|z", "x-y|z|w")) {
            val b = BlockedIntervals.parse(s)
            assertFalse(s.toString(), b.isOpen)
            assertTrue(s.toString(), b.toEvents(T0).isEmpty())
        }
    }

    @Test fun closingAtTheLastSignOfLifeIsStableAcrossRestarts() {
        val b = BlockedIntervals()
        b.shown(T0 + 10 * MIN); b.heartbeat(T0 + 12 * MIN)
        // 1re relance (à 20 min) : close au signe de vie, puis persistée.
        val first = BlockedIntervals.parse(b.serialize()).apply { closeAtLastSignOfLife() }
        assertFalse(first.isOpen)
        val stored = first.serialize()
        // 2e relance bien plus tard : la période n'a pas grandi.
        val second = BlockedIntervals.parse(stored)
        assertEquals(first.toEvents(T0 + 20 * MIN), second.toEvents(T0 + 3 * 60 * MIN))
        assertEquals(T0 + 12 * MIN, second.toEvents(T0 + 3 * 60 * MIN).last().ts)
        // Jeu devant depuis T0 : 10 min jouées, 2 de pause, le reste compte.
        assertEquals(10 * MIN + 168 * MIN, usageAfterReplay(second, T0 + 3 * 60 * MIN))
    }

    @Test fun displayStillGoingIsReplayedUpToNowAndStaysOpen() {
        // Reconstruction en direct pendant l'affichage : signe de vie « maintenant ».
        val b = BlockedIntervals()
        b.shown(T0 + 10 * MIN)
        b.heartbeat(T0 + 15 * MIN)
        val events = b.toEvents(T0 + 15 * MIN)
        assertEquals(listOf(T0 + 10 * MIN, T0 + 15 * MIN), events.map { it.ts })
        assertTrue("toEvents ne clôt rien", b.isOpen)
        b.hidden(T0 + 20 * MIN)
        assertFalse(b.isOpen)
        assertEquals(listOf(T0 + 10 * MIN, T0 + 20 * MIN), b.toEvents(T0 + 30 * MIN).map { it.ts })
    }

    @Test fun signsOfLifeOutsideADisplayOrInThePastAreIgnored() {
        val b = BlockedIntervals()
        b.heartbeat(T0)                                 // rien d'affiché : sans effet
        assertFalse(b.isOpen)
        b.shown(T0 + 10 * MIN); b.heartbeat(T0 + 15 * MIN); b.heartbeat(T0 + 12 * MIN)
        assertEquals(T0 + 15 * MIN, b.toEvents(T0 + 60 * MIN).last().ts)
        // Jamais rejouée au-delà de [now] (horloge reculée entre-temps).
        assertEquals(T0 + 13 * MIN, b.toEvents(T0 + 13 * MIN).last().ts)
        assertTrue(b.toEvents(T0 + 5 * MIN).isEmpty())
        assertNull(BlockedIntervals().toEvents(T0).firstOrNull())
    }
}
