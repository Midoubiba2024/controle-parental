package fr.controleparental.child.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** T1 : diffusion SOS seulement pour le SOS déclenché sur cet appareil, dans sa fenêtre. */
class SosWindowTest {

    private val max = 15 * 60_000L

    @Test fun localSosInsideWindowIsLive() {
        assertTrue(SosWindow.isLive("sos-1", "sos-1", 7, 7, 1_000, 1_000 + max, max))
    }

    @Test fun rowReopenedByParentIsNeverLive() {
        // Ancien SOS repassé en « active » côté serveur : identifiant différent ou aucun SOS local.
        assertFalse(SosWindow.isLive("sos-ancien", "sos-1", 7, 7, 1_000, 2_000, max))
        assertFalse(SosWindow.isLive("sos-ancien", null, 7, 7, 0, 2_000, max))
    }

    @Test fun windowIsMeasuredOnElapsedTimeAndBoot() {
        assertFalse(SosWindow.isLive("sos-1", "sos-1", 7, 7, 1_000, 1_001 + max, max))
        assertFalse(SosWindow.isLive("sos-1", "sos-1", 7, 8, 1_000, 2_000, max))   // redémarrage
        assertFalse(SosWindow.isLive("sos-1", "sos-1", 7, 7, 5_000, 1_000, max))   // incohérent
    }

    // --- LOT 13d : reprise de la diffusion après un redémarrage du téléphone ---

    private val wall = 1_800_000_000_000L

    @Test fun broadcastResumesAfterRebootWithTheTimeLeft() {
        // SOS déclenché, 4 minutes diffusées, redémarrage ; 6 minutes d'heure murale ont passé.
        val start = SosWindow.resumeAfterReboot(
            localBoot = 7, currentBoot = 8, consumedMs = 4 * 60_000L,
            startedWallMs = wall, nowWallMs = wall + 6 * 60_000L, nowElapsedMs = 40_000, maxMs = max,
        )
        // Le temps téléphone éteint compte : 6 minutes consommées, il en reste 9.
        assertEquals(40_000 - 6 * 60_000L, start)
        assertTrue(SosWindow.isLive("sos-1", "sos-1", 8, 8, start!!, 40_000 + 8 * 60_000L, max))
        assertFalse(SosWindow.isLive("sos-1", "sos-1", 8, 8, start, 40_000 + 9 * 60_000L + 1, max))
    }

    @Test fun noResumeOnceTheFifteenMinutesAreOver() {
        assertNull(SosWindow.resumeAfterReboot(7, 8, 2 * 60_000L, wall, wall + 16 * 60_000L, 40_000, max))
        assertNull(SosWindow.resumeAfterReboot(7, 8, max, wall, wall + 60_000L, 40_000, max))
    }

    @Test fun settingTheClockBackNeverExtendsTheWindow() {
        // Heure reculée pendant l'arrêt : on garde au moins le temps déjà diffusé.
        val start = SosWindow.resumeAfterReboot(7, 8, 10 * 60_000L, wall, wall - 3_600_000L, 40_000, max)
        assertEquals(40_000 - 10 * 60_000L, start)
        assertEquals(10 * 60_000L, SosWindow.consumedSoFar(10 * 60_000L, wall, wall - 3_600_000L))
        assertEquals(12 * 60_000L, SosWindow.consumedSoFar(10 * 60_000L, wall, wall + 12 * 60_000L))
    }

    @Test fun nothingToResumeWithoutARebootOrWithoutAStartTime() {
        assertNull(SosWindow.resumeAfterReboot(7, 7, 0, wall, wall + 1, 40_000, max))       // même démarrage
        assertNull(SosWindow.resumeAfterReboot(-1, 8, 0, wall, wall + 1, 40_000, max))      // démarrage inconnu
        assertNull(SosWindow.resumeAfterReboot(7, -1, 0, wall, wall + 1, 40_000, max))
        assertNull(SosWindow.resumeAfterReboot(7, 8, 60_000, 0, wall, 40_000, max))         // SOS d'avant ce lot
    }
}
