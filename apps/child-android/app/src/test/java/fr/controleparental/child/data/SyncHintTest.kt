package fr.controleparental.child.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 17 — signal léger « règles modifiées » + fréquence des relevés (device_sync_hint). */
class SyncHintTest {

    @Test fun lectureDeLaReponse() {
        assertEquals(SyncHint.Hint(7L, 5), SyncHint.parse("""{"rules_version": 7, "report_interval_min": 5}"""))
        assertEquals("borne haute", 240, SyncHint.parse("""{"rules_version": 0, "report_interval_min": 999}""")?.reportIntervalMin)
        assertEquals("borne basse", 1, SyncHint.parse("""{"rules_version": 0, "report_interval_min": 0}""")?.reportIntervalMin)
        assertNull(SyncHint.parse("pas du json"))
        assertNull(SyncHint.parse("""{"report_interval_min": 5}"""))
        assertNull(SyncHint.parse("""{"rules_version": -1, "report_interval_min": 5}"""))
    }

    @Test fun resynchroSeulementQuandLaVersionChange() {
        assertFalse("première lecture : le démarrage a déjà tout synchronisé", SyncHint.rulesChanged(null, 3))
        assertFalse(SyncHint.rulesChanged(3, 3))
        assertTrue(SyncHint.rulesChanged(3, 4))
        assertTrue("compteur remis à zéro (enfant recréé)", SyncHint.rulesChanged(9, 0))
    }

    @Test fun serveurSansLaMigration() {
        assertTrue(SyncHint.rpcMissing("http_404"))
        assertTrue(SyncHint.rpcMissing("http_404:PGRST202"))
        assertFalse(SyncHint.rpcMissing("http_401"))
        assertFalse(SyncHint.rpcMissing("http_0"))
    }
}
