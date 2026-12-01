package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 13d — pause avec durée, appliquée par le téléphone même hors ligne. */
class PauseTimerTest {

    private val min = 60_000L
    private val wall = 1_800_000_000_000L     // heure murale fictive
    private val boot = 12

    @Test fun pauseUntilResumeNeverEndsByItself() {
        val s = PauseTimer.start(null, null, wall, 5_000, boot)
        assertTrue(PauseTimer.isActive(s, wall + 30 * 24 * 60 * min, 9_999_999, boot))
        assertTrue(PauseTimer.isActive(s, wall - 60 * min, 0, boot + 1))
        assertNull(PauseTimer.remainingMs(s, wall, 5_000, boot))
        assertFalse(s.timed)
    }

    @Test fun fifteenMinutePauseEndsOnItsOwnOffline() {
        val s = PauseTimer.start(15 * min, null, wall, 5_000, boot)
        assertTrue(PauseTimer.isActive(s, wall + 14 * min, 5_000 + 14 * min, boot))
        assertEquals(1 * min, PauseTimer.remainingMs(s, wall + 14 * min, 5_000 + 14 * min, boot))
        assertFalse(PauseTimer.isActive(s, wall + 15 * min, 5_000 + 15 * min, boot))
        assertEquals(0L, PauseTimer.remainingMs(s, wall + 16 * min, 5_000 + 16 * min, boot))
    }

    @Test fun changingThePhoneClockDoesNotShortenOrExtendThePause() {
        val s = PauseTimer.start(30 * min, null, wall, 5_000, boot)
        // Heure avancée de 2 h au bout de 5 minutes : la pause continue.
        assertTrue(PauseTimer.isActive(s, wall + 125 * min, 5_000 + 5 * min, boot))
        // Heure reculée d'un jour : la pause finit quand même au bout de 30 minutes.
        assertFalse(PauseTimer.isActive(s, wall - 24 * 60 * min, 5_000 + 30 * min, boot))
    }

    @Test fun afterARebootTheWallClockTakesOver() {
        val s = PauseTimer.start(60 * min, null, wall, 5_000_000, boot)
        // Redémarrage 20 minutes plus tard : temps écoulé reparti de zéro.
        assertTrue(PauseTimer.isActive(s, wall + 20 * min, 30_000, boot + 1))
        assertEquals(40 * min, PauseTimer.remainingMs(s, wall + 20 * min, 30_000, boot + 1))
        assertFalse(PauseTimer.isActive(s, wall + 61 * min, 30_000, boot + 1))
        // Compteur de démarrages indisponible : heure murale.
        val unknown = PauseTimer.start(60 * min, null, wall, 5_000_000, -1)
        assertFalse(PauseTimer.isActive(unknown, wall + 61 * min, 5_000_000 + 10 * min, -1))
    }

    @Test fun inactiveStateAndBounds() {
        assertFalse(PauseTimer.isActive(PauseTimer.State(), wall, 0, boot))
        assertEquals(0L, PauseTimer.remainingMs(PauseTimer.State(), wall, 0, boot))
        // Durée nulle ou négative : jusqu'à reprise ; durée énorme : plafonnée à 24 h.
        assertFalse(PauseTimer.start(0, null, wall, 0, boot).timed)
        assertFalse(PauseTimer.start(-5, null, wall, 0, boot).timed)
        assertEquals(wall + 24 * 60 * min, PauseTimer.start(99_999 * min, null, wall, 0, boot).untilWallMs)
    }

    @Test fun messageIsKeptForThePauseScreen() {
        assertEquals("À table !", PauseTimer.start(null, "  À table !  ", wall, 0, boot).message)
        assertNull(PauseTimer.start(null, "   ", wall, 0, boot).message)
        assertEquals(500, PauseTimer.start(null, "a".repeat(700), wall, 0, boot).message!!.length)
    }
}
