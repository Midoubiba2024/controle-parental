package fr.controleparental.child.update

import fr.controleparental.child.BuildConfig
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * LOT 18 — Le délai aléatoire avant chaque installation (3 à 30 min, invariant b) est
 * celui des APK livrés : seule la variante d'essai « e2e » (téléphone virtuel) le
 * réduit. Ces tests tournent sur la variante debug, construite comme la release.
 */
class UpdateBuildConfigTest {
    @Test fun shippedBuildsWaitThreeToThirtyMinutesBeforeInstalling() {
        assertEquals(3 * 60_000L, BuildConfig.UPDATE_START_MIN_MS)
        assertEquals(27 * 60_000L, BuildConfig.UPDATE_START_JITTER_MS)
        assertEquals(UpdatePolicy.START_DELAY_MAX_MS, BuildConfig.UPDATE_START_MIN_MS + BuildConfig.UPDATE_START_JITTER_MS)
    }
}
