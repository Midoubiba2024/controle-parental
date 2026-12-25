package fr.controleparental.child.data

import fr.controleparental.child.data.CallConsent.Request
import fr.controleparental.child.data.CallConsent.Server
import fr.controleparental.child.data.CallConsent.Sharing
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 38 — L'accord de l'enfant, vu du téléphone : quand le journal d'appels peut être lu, et
 * ce que deviennent ses réponses hors réseau. Appareil et dates FICTIFS.
 */
class CallConsentTest {

    private val v = "2026-12-26"
    private val matin = "2026-12-26T09:00:00+00:00"
    private val soir = "2026-12-26T19:00:00+00:00"
    private val neuf = CallConsent("telephone-hugo")
    private val coupe = neuf.copy(server = Server(Sharing.OFF))
    private val partage = neuf.copy(server = Server(Sharing.ON, since = matin))
    private val demande = neuf.copy(server = Server(Sharing.OFF, request = Request("demande-1", matin)))

    private fun CallConsent.oui() = answered(true, v, "empreinte")
    private fun CallConsent.non() = answered(false, v, null)
    /** Le serveur enregistre la première réponse qui attend. */
    private fun CallConsent.enregistre(etat: Server, resultat: String = "ok") = recorded(waiting.first(), etat, resultat)
    private fun CallConsent.choix() = waiting.map { it.accept }

    // --- Quand le journal d'appels peut être lu ------------------------------------------

    @Test fun rienSansLEnfantNiSansLeServeur() {
        for (etat in listOf(neuf, coupe, demande)) {
            assertNull(etat.sharing)
            assertFalse("interrupteur coupé par défaut", etat.chosen)
        }
        val accepte = demande.oui()
        assertNull("pas encore enregistré par le serveur", accepte.sharing)
        assertTrue("mais l'interrupteur montre son choix", accepte.chosen)
        val confirme = accepte.enregistre(Server(Sharing.ON, since = soir))
        assertEquals(CallSharing("telephone-hugo", soir), confirme.sharing)
        assertTrue(confirme.waiting.isEmpty())
    }

    @Test fun unRetraitHorsReseauArreteToutDeSuite() {
        val retire = partage.non()
        assertNull(retire.sharing)
        assertFalse(retire.chosen)
        // Le serveur, pas encore prévenu, dit toujours « partagé » : cela ne rouvre rien.
        assertNull(retire.copy(server = Server(Sharing.ON, since = matin)).sharing)
    }

    @Test fun unAccordPerimeNOuvreRien() {
        for (raison in listOf(Sharing.AGE, Sharing.TERMS)) {
            val perime = neuf.copy(server = Server(raison))
            assertNull("$raison", perime.sharing)
            assertFalse("$raison : il choisit de nouveau", perime.chosen)
        }
        assertNull("partagé sans date : illisible, donc fermé", neuf.copy(server = Server(Sharing.ON)).sharing)
    }

    // --- Réponses qui attendent -------------------------------------------------------------

    @Test fun retraitPuisAccordPartentTousLesDeuxDansLOrdre() {
        val etat = partage.non().oui()
        assertEquals("sinon les appels passés entre les deux partiraient", listOf(false, true), etat.choix())
        val moitie = etat.enregistre(Server(Sharing.OFF))
        assertEquals(listOf(true), moitie.choix())
        assertNull(moitie.sharing)
        assertEquals(soir, moitie.enregistre(Server(Sharing.ON, since = soir)).sharing?.since)
    }

    @Test fun couperEffaceLAccordPasEncoreParti() {
        assertEquals(listOf(false), coupe.oui().non().choix())
        assertEquals(listOf(false), partage.non().oui().non().choix())
        assertEquals("deux accords n'en font qu'un", listOf(true), coupe.oui().oui().choix())
    }

    @Test fun leNonRepondALaDemandeMemeApresUnOuiHorsReseau() {
        assertEquals("demande-1", demande.non().waiting.single().requestId)
        assertEquals("demande-1", demande.oui().non().waiting.single().requestId)
        assertNull(demande.oui().request)
        assertNull("rien à répondre", coupe.non().waiting.single().requestId)
    }

    @Test fun lAccordPorteLesArretsConnusDuTelephone() {
        val arrete = neuf.copy(server = Server(Sharing.OFF, stoppedAt = matin, stops = 2))
        assertEquals(2, arrete.oui().waiting.single().stops)
        assertEquals(0, neuf.oui().waiting.single().stops)
    }

    @Test fun changerDAvisPendantLEnvoi() {
        val envoye = coupe.oui()
        val depuis = envoye.non()
        assertEquals("la réponse arrivée trop tard ne rouvre rien", depuis, depuis.recorded(envoye.waiting.first(), Server(Sharing.ON, since = soir), "ok"))
        val retrait = partage.non()
        val puisOui = retrait.oui()
        assertEquals(listOf(true), puisOui.recorded(retrait.waiting.first(), Server(Sharing.OFF), "ok").choix())
    }

    // --- Accord que le serveur n'a pas gardé ---------------------------------------------------

    @Test fun unAccordNonGardeSExplique() {
        val off = Server(Sharing.OFF)
        assertNull("les textes à accepter se voient déjà", coupe.oui().enregistre(off.copy(termsOk = false), "terms_required").problem)
        assertNull("l'arrêt par un parent aussi", coupe.oui().enregistre(off.copy(stoppedAt = matin, stops = 1), "stopped_meanwhile").problem)
        val limite = coupe.oui().enregistre(off, "rate_limited")
        assertEquals("rate_limited", limite.problem)
        assertFalse(limite.chosen)
        assertNull("effacé par la réponse suivante", limite.oui().problem)
    }

    @Test fun partageRefuseParLeServeurFerme() {
        val s = partage.sharing!!
        assertNull(partage.ended(s).sharing)
        assertFalse(partage.ended(s).chosen)
        assertEquals("un accord plus récent reste", partage, partage.ended(s.copy(since = soir)))
    }

    // --- Mémoire du téléphone ----------------------------------------------------------------------

    @Test fun relireCeQuiAEteEcrit() {
        val complet = partage.non().oui().copy(problem = "rate_limited", notified = "demande-1", opened = "demande-1")
        for (etat in listOf(neuf, coupe, partage, demande, complet, neuf.copy(server = Server(Sharing.OFF, stoppedAt = soir, stops = 3, termsOk = false)))) {
            assertEquals(etat, CallConsent.fromJson(etat.toJson()))
        }
        assertNull(CallConsent.fromJson(null))
        assertNull("illisible : comme si rien n'était accepté", CallConsent.fromJson("{"))
    }

    @Test fun lireLesReponsesDuServeur() {
        val on = CallConsent.server(JSONObject("""{"sharing":"on","since":"$matin","decision":"accepted","decided_at":"$matin","stops":1,"basis":"child_assent","terms_ok":true,"request":null,"server_time":"$soir"}"""))
        assertEquals(Server(Sharing.ON, since = matin, stops = 1), on)
        val arrete = CallConsent.server(JSONObject("""{"sharing":"off","since":null,"decision":"stopped","decided_at":"$soir","stops":2,"terms_ok":false,"request":{"id":"demande-2","requested_at":"$soir"}}"""))
        assertEquals(Server(Sharing.OFF, stoppedAt = soir, stops = 2, termsOk = false, request = Request("demande-2", soir)), arrete)
        assertEquals("un mot inconnu ne vaut jamais accord", Sharing.OFF, CallConsent.server(JSONObject("""{"sharing":"peut-etre"}""")).sharing)
    }
}
