package fr.controleparental.child.service

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceControlReleaseTest {

    @Test
    fun `retrait refusé une fois puis réussi au deuxième essai`() = runBlocking {
        var attempts = 0
        val waits = mutableListOf<Long>()
        val result = DeviceControlRelease.run(
            isEnrolled = { false },
            relinquish = { attempts++ },
            isReleased = { attempts >= 2 },
            wait = { waits += it },
        )

        assertTrue(result.released)
        assertEquals(2, result.attempts)
        assertEquals(2, attempts)
        assertTrue(DeviceControlRelease.RETRY_DELAY_MS in waits)
    }

    @Test
    fun `trois refus restent en attente et ne concluent jamais au succès`() = runBlocking {
        var attempts = 0
        val result = DeviceControlRelease.run(
            isEnrolled = { false },
            relinquish = { attempts++ },
            isReleased = { false },
            wait = {},
        )

        assertFalse(result.released)
        assertEquals(DeviceControlRelease.MAX_ATTEMPTS, result.attempts)
        assertEquals(DeviceControlRelease.MAX_ATTEMPTS, attempts)
    }

    @Test
    fun `statut déjà rendu ne provoque aucun nouvel appel`() = runBlocking {
        var attempts = 0
        val result = DeviceControlRelease.run(
            isEnrolled = { false },
            relinquish = { attempts++ },
            isReleased = { true },
            wait = {},
        )
        assertTrue(result.released)
        assertEquals(0, result.attempts)
        assertEquals(0, attempts)
    }

    @Test
    fun `un nouvel appairage annule la reprise avant toute action`() = runBlocking {
        var attempts = 0
        val result = DeviceControlRelease.run(
            isEnrolled = { true },
            relinquish = { attempts++ },
            isReleased = { false },
            wait = {},
        )
        assertFalse(result.released)
        assertTrue(result.cancelledForEnrollment)
        assertEquals(0, attempts)
    }
}
