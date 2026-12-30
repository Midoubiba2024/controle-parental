package fr.controleparental.child.enforce

import fr.controleparental.child.enforce.NetworkRecovery.Read
import org.junit.Assert.*
import org.junit.Test

class NetworkRecoveryTest {
    @Test fun retourPrioritaireAvantLeReleveSansAttendreLaCadence() {
        val r = NetworkRecovery()
        assertFalse(r.busy())
        r.available(500)
        assertTrue(r.busy())
        assertEquals(listOf(Read.FILTER, Read.RULES, Read.COMMANDS), r.take(501))
        r.finished(Read.RULES, true, 600)
        r.finished(Read.COMMANDS, true, 700)
        assertTrue(r.busy())
        assertFalse(r.takeReport())
        r.finished(Read.FILTER, true, 800)
        assertFalse(r.busy())
        assertTrue(r.takeReport())
        assertFalse(r.takeReport())
        assertTrue(r.take(60_000).isEmpty())
    }

    @Test fun signauxRapprochesUneSeuleLecturePuisNouveauRetour() {
        val r = NetworkRecovery()
        r.available(0)
        r.available(500)
        val first = r.take(600)
        assertEquals(3, first.size)
        r.available(800)
        assertTrue(r.take(900).isEmpty())
        first.forEach { r.finished(it, true, 1_000) }
        r.available(4_000)
        assertTrue(r.take(4_500).isEmpty())
        r.available(6_000)
        assertEquals(first, r.take(6_001))
    }

    @Test fun unSeulNouvelEssaiParLectureEnEchecMemeSiUneAutreEstLente() {
        for (success in listOf(false, true)) {
            val r = NetworkRecovery()
            r.available(0)
            r.take(0)
            r.finished(Read.FILTER, false, 50)
            r.finished(Read.COMMANDS, true, 70)
            assertFalse(r.takeReport())
            assertTrue(r.take(1_049).isEmpty())
            assertEquals(listOf(Read.FILTER), r.take(1_050))
            r.finished(Read.FILTER, success, 1_100)
            r.finished(Read.RULES, true, 1_500)
            assertFalse(r.busy())
            assertTrue(r.takeReport())
            assertTrue(r.take(120_000).isEmpty())
        }
    }
}
