package fr.controleparental.child.ui

import fr.controleparental.child.R
import fr.controleparental.child.data.CallConsent
import fr.controleparental.child.data.CallConsent.Request
import fr.controleparental.child.data.CallConsent.Server
import fr.controleparental.child.data.CallConsent.Sharing
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.mydata.CallConsentUi
import fr.controleparental.child.ui.mydata.CallConsentUi.State
import java.time.ZoneOffset
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 38 — Ce que l'enfant lit sur le partage de ses appels : la même phrase sur l'écran
 * d'accord et dans « Réglages ». Appareil, dates et demandes FICTIFS.
 */
class CallConsentUiTest {

    private val matin = "2026-12-26T09:00:00+00:00"
    private val neuf = CallConsent("telephone-hugo")
    private val coupe = neuf.copy(server = Server(Sharing.OFF))
    private val partage = neuf.copy(server = Server(Sharing.ON, since = matin))
    private val textesChanges = neuf.copy(server = Server(Sharing.TERMS))
    private val arrete = neuf.copy(server = Server(Sharing.OFF, stoppedAt = matin, stops = 1))
    private val quinzeAns = neuf.copy(server = Server(Sharing.AGE))
    private val textes = neuf.copy(server = Server(Sharing.TERMS, termsOk = false))
    private val demande = neuf.copy(server = Server(Sharing.OFF, request = Request("demande-1", matin)))

    private fun ui(c: CallConsent?, autorise: Boolean = true) = CallConsentUi.of(c, autorise)
    private fun CallConsent.choix(accepte: Boolean) = answered(accepte, "2026-12-26", null)

    @Test fun coupeTantQueLEnfantNARienChoisi() {
        for (c in listOf(null, neuf, coupe)) assertEquals(CallConsentUi(), ui(c))
        assertEquals("une demande des parents n'active rien", CallConsentUi(asked = true), ui(demande))
    }

    @Test fun chaqueSituationASaPhrase() {
        val attendu = listOf(
            Triple(partage, true, State.SHARED),
            Triple(partage, false, State.NO_PERMISSION),
            Triple(coupe.choix(true), true, State.WAITING),
            Triple(partage.choix(false), true, State.OFF),
            Triple(textesChanges, true, State.NEW_TEXTS),
            Triple(textes, true, State.TERMS),
            Triple(arrete, true, State.STOPPED),
            Triple(quinzeAns, true, State.AGE),
            Triple(coupe.copy(problem = "rate_limited"), true, State.TOO_MANY),
            Triple(coupe.copy(problem = "update_required"), true, State.UPDATE),
        )
        for ((c, autorise, etat) in attendu) assertEquals(etat, ui(c, autorise).state)
        assertEquals("une phrase par situation", State.entries.size, State.entries.map { it.text }.toSet().size)
    }

    /** L'écran dit « partagé » exactement quand le relevé lit les appels, et l'interrupteur suit l'enfant. */
    @Test fun lEcranDitLaVerite() {
        val departs = listOf(neuf, coupe, partage, textesChanges, arrete, quinzeAns, textes, demande)
        val etats = departs.flatMap { listOf(it, it.choix(true), it.choix(false), it.choix(false).choix(true)) }
        for (c in etats) for (autorise in listOf(true, false)) {
            val ui = ui(c, autorise)
            assertEquals("$c autorisé=$autorise", c.sharing != null && autorise, ui.state == State.SHARED)
            assertEquals("$c", c.chosen, ui.on)
        }
    }

    @Test fun seulUnAccordGardeEstConfirme() {
        assertTrue(ui(partage).copy(answered = true).done)
        assertFalse("accord refusé par le serveur : la question reste, avec la raison", ui(arrete).copy(answered = true).done)
        assertFalse("rien répondu depuis l'ouverture", ui(partage).done)
        // Un refus est toujours confirmé, quoi qu'en dise l'état d'avant.
        for (c in listOf(coupe, arrete, textes, quinzeAns)) {
            val refus = ui(c).copy(answered = false)
            assertTrue(refus.done)
            assertEquals(R.string.calls_refused, (refus.stateText(ZoneOffset.UTC) as UiText.Res).id)
        }
    }

    @Test fun sansLesNouveauxTextesOnNePeutQueRefuser() {
        assertFalse(ui(textes).canAccept)
        for (c in listOf(coupe, demande, arrete, quinzeAns, textesChanges)) assertTrue(ui(c).canAccept)
    }

    @Test fun lesDatesSontCellesDuServeur() {
        val avant = Locale.getDefault()
        try {
            Locale.setDefault(Locale.FRANCE)
            for (c in listOf(partage, arrete)) {
                assertEquals(listOf("26 décembre 2026", UiText.TimeOfDay(9 * 60)), (ui(c).stateText(ZoneOffset.UTC) as UiText.Res).args)
                assertEquals(listOf("26 décembre 2026", UiText.TimeOfDay(10 * 60)), (ui(c).stateText(ZoneOffset.ofHours(1)) as UiText.Res).args)
            }
        } finally {
            Locale.setDefault(avant)
        }
    }
}
