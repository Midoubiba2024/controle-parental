package fr.controleparental.child.data

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 30 — mode direct (console d'un parent ouverte) : échéances en mémoire, bornées,
 * rattachées à l'appareil appairé, et déclaration faite une seule fois.
 */
class DirectModeTest {

    private val LEA = "appareil-lea"
    private val HUGO = "appareil-hugo"
    private val T0 = 1_000_000L

    private fun signal(releve: Long?, commandes: Long = 0L) = SyncHint.Hint(7L, 15, liveReportMs = releve, fastCommandsMs = commandes)

    @After fun remettreAZero() = DirectMode.clear()

    @Test fun lEcheanceSuitLeTempsRestantDonneParLeServeur() {
        val w = DirectMode.Window.of(LEA, signal(90_000L, 30_000L), T0)!!
        assertTrue(w.reportsEachMinute(LEA, T0))
        assertTrue(w.reportsEachMinute(LEA, T0 + 89_999L))
        assertFalse("console fermée depuis 90 s : fréquence choisie", w.reportsEachMinute(LEA, T0 + 90_000L))
        assertTrue(w.fastCommands(LEA, T0 + 29_999L))
        assertFalse("mode rapide : sa propre échéance, plus courte", w.fastCommands(LEA, T0 + 30_000L))
    }

    @Test fun aucuneConsoleOuverteRienEnCours() {
        assertNull(DirectMode.Window.of(LEA, signal(0L), T0))
        assertNull("serveur sans la migration 0092", DirectMode.Window.of(LEA, signal(null), T0))
    }

    @Test fun jamaisPlusDeCinqMinutesQuoiQueRepondeLeServeur() {
        val w = DirectMode.Window.of(LEA, signal(24 * 3_600_000L, 24 * 3_600_000L), T0)!!
        assertTrue(w.reportsEachMinute(LEA, T0 + 5 * 60_000L - 1))
        assertFalse(w.reportsEachMinute(LEA, T0 + 5 * 60_000L))
        assertFalse(w.fastCommands(LEA, T0 + 5 * 60_000L))
        assertEquals(0L, DirectMode.boundedMs(-1L))
    }

    @Test fun unAutreAppairageNeLHeritePas() {
        val w = DirectMode.Window.of(LEA, signal(90_000L, 90_000L), T0)!!
        assertFalse(w.reportsEachMinute(HUGO, T0))
        assertFalse(w.fastCommands(HUGO, T0))
        assertFalse("téléphone retiré", w.reportsEachMinute(null, T0))
    }

    @Test fun leDernierSignalRemplaceLePrecedentEtPeutLArreter() {
        DirectMode.update(DirectMode.Window.of(LEA, signal(90_000L), T0))
        assertTrue(DirectMode.window.value!!.reportsEachMinute(LEA, T0))
        DirectMode.update(DirectMode.Window.of(LEA, signal(0L), T0 + 15_000L))
        assertNull("console fermée : arrêt au signal suivant, sans attendre l'échéance", DirectMode.window.value)
    }

    @Test fun laLigneEnDirectNEstMontreeQueSiElleEstVraie() {
        val w = DirectMode.Window.of(LEA, signal(90_000L), T0)
        assertEquals(DirectMode.SHOW_LIVE_LINE, DirectMode.showsLiveLine(w, LEA, T0, supervisionVisible = true))
        assertFalse("échéance passée", DirectMode.showsLiveLine(w, LEA, T0 + 90_000L, supervisionVisible = true))
        assertFalse("supervision non visible : aucun relevé ne part", DirectMode.showsLiveLine(w, LEA, T0, supervisionVisible = false))
        assertFalse(DirectMode.showsLiveLine(null, LEA, T0, supervisionVisible = true))
        val commandesSeules = DirectMode.Window.of(LEA, signal(0L, 90_000L), T0)
        assertFalse("les commandes rapides seules ne changent pas les relevés", DirectMode.showsLiveLine(commandesSeules, LEA, T0, true))
    }

    // --- « Cette appli connaît le mode direct » : une fois par appairage et par version ---

    @Test fun declareeUneFoisParAppairageEtParVersion() {
        assertTrue("jamais déclaré", DirectAckMemo.needsAck(null, LEA, 40))
        val fait = DirectAckMemo(LEA, 40)
        assertFalse("déjà dit : même appareil, même version", DirectAckMemo.needsAck(fait, LEA, 40))
        assertTrue("nouvelle version de l'appli", DirectAckMemo.needsAck(fait, LEA, 41))
        assertTrue("nouvel appairage", DirectAckMemo.needsAck(fait, HUGO, 40))
    }

    @Test fun refusDuServeurOnAttendPannePassagereNon() {
        for (code in listOf("http_404:PGRST202", "http_404", "http_403:42501", "http_400")) {
            assertTrue("$code : on ne redemande pas toutes les 15 s", DirectAckMemo.waitsBeforeRetry(code))
        }
        for (code in listOf("http_0", "http_500", "http_503", "http_401", "refresh_http_0")) {
            assertFalse("$code : nouvel essai à la relève suivante", DirectAckMemo.waitsBeforeRetry(code))
        }
    }
}
