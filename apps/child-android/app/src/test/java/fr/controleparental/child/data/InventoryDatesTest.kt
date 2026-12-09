package fr.controleparental.child.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** LOT 21 — Invariant (c) : aucune date d'installation antérieure à l'appairage n'est envoyée. */
class InventoryDatesTest {
    private val appairage = 1_765_000_000_000L

    @Test fun installeeAvantLAppairageDateeDeLAppairage() {
        assertEquals(appairage, CollectionWindows.installedAtSince(appairage - 86_400_000L * 300, appairage))
        assertEquals(appairage, CollectionWindows.installedAtSince(appairage - 1, appairage))
    }

    @Test fun installeeApresLAppairageInchangee() {
        assertEquals(appairage + 60_000L, CollectionWindows.installedAtSince(appairage + 60_000L, appairage))
    }

    @Test fun dateInconnueOuAppairageAncien() {
        assertNull(CollectionWindows.installedAtSince(null, appairage))
        assertEquals(42L, CollectionWindows.installedAtSince(42L, 0L))
    }
}
