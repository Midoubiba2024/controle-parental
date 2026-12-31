package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Test

class SetupWindowTest {
    private val start = SetupWindow(SetupWindow.PRODUCTION_DURATION, 10_000, 10_000_000, 4)

    @Test fun `hors variante e2e la fenêtre livrée reste de trente minutes`() {
        assertEquals(1_800_000L, SetupWindow.PRODUCTION_DURATION)
        assertEquals(1_800_000L, SetupWindow.durationFor("release", 180_000L))
        assertEquals(1_800_000L, SetupWindow.durationFor("debug", 1L))
        assertEquals(1_800_000L, SetupWindow.durationFor("e2e", 0L))
        assertEquals(1_800_000L, SetupWindow.durationFor("e2e", 99_000_000L))
        assertEquals(180_000L, SetupWindow.durationFor("e2e", 180_000L))
        // Les tests JVM tournent sur la variante debug : la durée effective y est celle livrée.
        assertEquals(1_800_000L, SetupWindow.DURATION)
    }

    @Test fun `trente minutes même si le parent recule son horloge`() {
        val checkpoint = start.at(610_000, 1_000_000, 4)
        assertEquals(1_200_000L, checkpoint.remaining)
        assertEquals(1L, checkpoint.at(1_809_999, 123, 4).remaining)
        val expired = checkpoint.at(1_810_000, 124, 4)
        assertEquals(0L, expired.at(0, 0, 5).remaining)
    }

    @Test fun `redémarrer ne redonne ni le budget utilisé ni le temps éteint`() {
        val checkpoint = start.at(610_000, 10_600_000, 4)
        val boot = checkpoint.at(20_000, 10_700_000, 5)
        assertEquals(1_100_000L, boot.remaining)
        assertEquals(0L, boot.at(1_120_000, 0, 5).remaining)
        assertEquals(0L, checkpoint.at(100, 8_000_000, 5).remaining)
        assertEquals(0L, checkpoint.at(1_200_000, 10_600_001, 5).remaining)
    }
}
