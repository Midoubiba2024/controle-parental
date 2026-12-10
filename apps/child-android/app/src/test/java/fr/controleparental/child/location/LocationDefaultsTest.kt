package fr.controleparental.child.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * LOT 21 (docs/18 §2.5) — hors ligne, avant toute lecture réussie du réglage, la position
 * est DÉSACTIVÉE (le serveur fournit toujours une ligne explicite ; jamais un défaut plus
 * permissif que le sien).
 */
class LocationDefaultsTest {
    @Test fun positionDesactiveeParDefaut() {
        assertFalse(LocationRepository.Settings.DEFAULT.enabled)
        assertEquals("off", LocationRepository.Settings.DEFAULT.mode)
    }
}
