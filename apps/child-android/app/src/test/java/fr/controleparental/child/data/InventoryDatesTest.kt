package fr.controleparental.child.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * LOT 21 — Invariant (c) : aucune date d'installation d'avant l'appairage ni d'une coupure
 * n'est envoyée ; elle part INCONNUE, jamais remplacée par la date d'appairage (relecture,
 * constat 4).
 */
class InventoryDatesTest {
    private val appairage = 1_765_000_000_000L
    private val min = 60_000L

    @Test fun installeeAvantLAppairageDateInconnue() {
        assertNull(CollectionWindows.installedAtSince(appairage - 86_400_000L * 300, appairage))
        assertNull(CollectionWindows.installedAtSince(appairage - 1, appairage))
    }

    @Test fun installeeApresLAppairageInchangee() {
        assertEquals(appairage, CollectionWindows.installedAtSince(appairage, appairage))
        assertEquals(appairage + 60_000L, CollectionWindows.installedAtSince(appairage + 60_000L, appairage))
    }

    @Test fun installeePendantUneCoupureDateInconnue() {
        val coupure = listOf(VisibilityGaps.Gap(appairage + 10 * min, appairage + 20 * min))
        assertNull(CollectionWindows.installedAtSince(appairage + 15 * min, appairage, coupure))
        assertNull(CollectionWindows.installedAtSince(appairage + 10 * min, appairage, coupure))
        assertEquals(appairage + 20 * min, CollectionWindows.installedAtSince(appairage + 20 * min, appairage, coupure))
        assertEquals(appairage + 5 * min, CollectionWindows.installedAtSince(appairage + 5 * min, appairage, coupure))
    }

    @Test fun dateInconnueOuAppairageAncien() {
        assertNull(CollectionWindows.installedAtSince(null, appairage))
        assertEquals(42L, CollectionWindows.installedAtSince(42L, 0L))
    }
}
