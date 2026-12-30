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
        assertFalse(r.takeReport(700))
        r.finished(Read.FILTER, true, 800)
        assertFalse(r.busy())
        assertTrue(r.takeReport(800))
        assertFalse(r.takeReport(800))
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
            assertFalse(r.takeReport(70))
            assertTrue(r.take(1_049).isEmpty())
            assertEquals(listOf(Read.FILTER), r.take(1_050))
            r.finished(Read.FILTER, success, 1_100)
            r.finished(Read.RULES, true, 1_500)
            assertFalse(r.busy())
            assertTrue(r.takeReport(1500))
            assertTrue(r.take(120_000).isEmpty())
        }
    }

    private fun apresDeuxEchecsDuFiltre(): NetworkRecovery {
        val r = NetworkRecovery()
        r.available(0)
        r.take(0)
        r.finished(Read.RULES, true, 10)
        r.finished(Read.COMMANDS, true, 20)
        r.finished(Read.FILTER, false, 30)
        assertEquals(listOf(Read.FILTER), r.take(1_030))
        r.finished(Read.FILTER, false, 1_100)
        assertFalse(r.busy())
        return r
    }

    @Test fun retourApresDeuxEchecsAvantCinqSecondes() {
        val r = apresDeuxEchecsDuFiltre()
        r.available(4_000)
        assertEquals(listOf(Read.FILTER), r.take(4_000))
    }

    @Test fun signalPendantLePremierEssaiConserveSiLaRepriseEchoueAussi() {
        val r = NetworkRecovery()
        r.available(0)
        r.take(0)
        r.available(100)
        r.finished(Read.FILTER, false, 200)
        assertEquals(listOf(Read.FILTER), r.take(1_200))
        r.finished(Read.FILTER, false, 1_300)
        assertTrue(r.take(2_299).isEmpty())
        assertEquals(listOf(Read.FILTER), r.take(2_300))
        r.finished(Read.FILTER, false, 2_400)
        assertTrue(r.take(20_000).isEmpty())
    }

    @Test fun signalPendantLaRepriseQuiEchoue() {
        val r = NetworkRecovery()
        r.available(0)
        r.take(0)
        r.finished(Read.FILTER, false, 30)
        r.take(1_030)
        r.available(1_100)
        r.available(1_200)
        r.finished(Read.FILTER, false, 1_300)
        assertTrue(r.take(1_301).isEmpty())
        assertEquals(listOf(Read.FILTER), r.take(2_300))
        r.finished(Read.FILTER, false, 2_500)
        assertTrue(r.take(20_000).isEmpty())
    }

    @Test fun premiereValidationTardiveRelanceSeulementLeFiltreEnEchec() {
        val r = apresDeuxEchecsDuFiltre()
        r.validated(8_000, availableAt = 0)
        assertEquals(listOf(Read.FILTER), r.take(8_000))
    }

    @Test fun lesCinqSecondesPartentDuSuccesDeChaqueLecture() {
        val r = NetworkRecovery()
        r.available(0)
        r.take(0)
        r.finished(Read.FILTER, true, 4_500)
        r.finished(Read.COMMANDS, true, 100)
        r.finished(Read.RULES, true, 3_000)
        r.available(5_100)
        assertEquals(listOf(Read.COMMANDS), r.take(5_100))
    }

    @Test fun seulLePremierEssaiDuFiltreEstCourt() {
        val r = NetworkRecovery()
        r.available(0)
        r.take(0)
        assertFalse(r.isRetry(Read.FILTER))
        r.finished(Read.FILTER, false, 2_000)
        assertEquals(listOf(Read.FILTER), r.take(3_000))
        assertTrue(r.isRetry(Read.FILTER))
        r.finished(Read.FILTER, true, 6_000)
        r.available(12_000)
        assertEquals(listOf(Read.FILTER), r.take(12_000))
        assertFalse(r.isRetry(Read.FILTER))
    }

    @Test fun cycleDesMessagesImmediatMemeSiLesCommandesViennentDEtreLues() {
        val r = NetworkRecovery()
        r.available(0)
        val reads = r.take(0)
        assertFalse(r.takeCycle(0))
        reads.forEach { r.finished(it, true, 100) }
        assertTrue(r.takeReport(100))
        assertTrue(r.takeCycle(100))
        assertTrue(r.commandsCovered(101))
        assertFalse(r.takeCycle(101))
        // Même si le filtre mobilise les dix secondes, les commandes
        // restent couvertes jusqu'à l'échéance normale de quinze secondes.
        assertTrue(r.commandsCovered(5_100))
        assertTrue(r.commandsCovered(10_000))
        assertFalse(r.commandsCovered(15_100))
    }

    @Test fun lesSignauxNeRepoussentPasLesRelevesEtMessagesAuDelaDeDixSecondes() {
        val r = NetworkRecovery()
        r.available(500)
        r.take(500)
        r.finished(Read.RULES, true, 600)
        r.available(6_000)
        assertEquals(listOf(Read.RULES), r.take(6_000))
        r.available(10_400)
        assertTrue(r.blocksRoutine(10_499))
        assertFalse(r.takeCycle(10_499))
        assertFalse(r.takeReport(10_499))
        assertTrue(r.busy())
        assertFalse(r.blocksRoutine(10_500))
        assertTrue(r.takeReport(10_500))
        assertTrue(r.takeCycle(10_500))
        r.available(11_000)
        assertFalse(r.blocksRoutine(11_000))
        Read.entries.forEach { r.finished(it, true, 15_500) }
        assertFalse(r.takeReport(15_500))
        assertFalse(r.takeCycle(15_500))
        r.available(21_000)
        assertTrue(r.blocksRoutine(21_001))
    }
}
