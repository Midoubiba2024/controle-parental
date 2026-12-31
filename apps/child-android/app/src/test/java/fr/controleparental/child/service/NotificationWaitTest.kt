package fr.controleparental.child.service

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Démarrage du service : la notification de supervision s'affiche un instant après startForeground. */
class NotificationWaitTest {

    @Test
    fun `notification affichee en retard - on attend juste ce qu'il faut`() = runBlocking {
        var lectures = 0
        assertTrue(SupervisionService.waitUntil(limitMs = 200, stepMs = 1) { ++lectures == 4 })
        assertEquals(4, lectures)
    }

    @Test
    fun `deja visible - aucune attente`() = runBlocking {
        var lectures = 0
        assertTrue(SupervisionService.waitUntil(limitMs = 200, stepMs = 1) { lectures++; true })
        assertEquals(1, lectures)
    }

    @Test
    fun `jamais visible - l'attente s'arrete et le constat reste invisible`() = runBlocking {
        var lectures = 0
        assertFalse(SupervisionService.waitUntil(limitMs = 5, stepMs = 1) { lectures++; false })
        assertEquals(6, lectures)
    }
}
