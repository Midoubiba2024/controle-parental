package fr.controleparental.child.compliance

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 21 — File d'attente hors ligne des réponses à l'écran d'accord. */
class AssentQueueTest {

    private val v = "2026-12-01"
    private fun p(granted: Boolean, at: Long = 1L) = AssentQueue.Pending(granted, v, null, at)

    @Test fun unDoubleAppuiNeFaitPasDeDoublon() {
        val q = AssentQueue.add(AssentQueue.add(emptyList(), p(true)), p(true, 2L))
        assertEquals(1, q.size)
    }

    @Test fun refusPuisAccordSontGardesDansLOrdre() {
        val q = AssentQueue.add(AssentQueue.add(emptyList(), p(false)), p(true, 2L))
        assertEquals(listOf(false, true), q.map { it.granted })
        val after = AssentQueue.after(q, AssentQueue.Outcome.RECORDED, 10L)
        assertEquals(listOf(true), after.map { it.granted })
    }

    @Test fun rejouerJusquAuSucces() {
        val q = listOf(p(true))
        assertEquals(q, AssentQueue.after(q, AssentQueue.outcome(false, null), 10L))
        assertEquals(AssentQueue.Outcome.RETRY, AssentQueue.outcome(false, "device_required"))
        assertTrue(AssentQueue.after(q, AssentQueue.Outcome.ALREADY_RECORDED, 10L).isEmpty())
        assertTrue("erreur définitive : abandonnée", AssentQueue.after(q, AssentQueue.outcome(false, "missing_params"), 10L).isEmpty())
    }

    @Test fun tooManyRequestsAttendSansRafale() {
        val q = AssentQueue.after(listOf(p(true)), AssentQueue.outcome(false, "too_many_requests"), 1_000L)
        assertEquals(1, q.size)
        assertFalse(AssentQueue.ready(q, 1_000L))
        assertTrue(AssentQueue.ready(q, 1_000L + AssentQueue.RATE_LIMIT_BACKOFF_MS))
    }

    @Test fun persistance() {
        val q = listOf(p(false, 5L), AssentQueue.Pending(true, v, "ab".repeat(32), 6L, notBefore = 9L))
        assertEquals(q, AssentQueue.fromJson(AssentQueue.toJson(q)))
        assertTrue(AssentQueue.fromJson("n'importe quoi").isEmpty())
        assertTrue(AssentQueue.fromJson(null).isEmpty())
    }

    @Test fun uneReponseDonneePendantLEnvoiNEstJamaisPerdue() {
        // Relecture N11 : l'envoi de l'accord est en cours ; l'enfant change d'avis (refus).
        val accord = p(true, at = 1L)
        val pendantLEnvoi = AssentQueue.add(listOf(accord), p(false, at = 2L))
        val apres = AssentQueue.afterItem(pendantLEnvoi, accord, AssentQueue.Outcome.RECORDED, now = 3L)
        assertEquals(listOf(p(false, at = 2L)), apres)
        // Limite de débit : seule la réponse envoyée attend ; l'ajout reste derrière.
        val limite = AssentQueue.afterItem(pendantLEnvoi, accord, AssentQueue.Outcome.RATE_LIMITED, now = 3L)
        assertEquals(3L + AssentQueue.RATE_LIMIT_BACKOFF_MS, limite.first().notBefore)
        assertEquals(2, limite.size)
        // Réponse déjà retirée de la file : rien ne change.
        assertEquals(listOf(p(false, at = 2L)), AssentQueue.afterItem(listOf(p(false, at = 2L)), accord, AssentQueue.Outcome.RECORDED, 3L))
    }

    @Test fun reponseDe15AnsGardeSonIntentionDeConsentement() {
        val q = AssentQueue.add(listOf(p(true)), AssentQueue.Pending(true, v, null, 5L, asConsent = true))
        assertEquals("même réponse, mais cette fois comme consentement : gardée", 2, q.size)
        assertEquals(q, AssentQueue.fromJson(AssentQueue.toJson(q)))
    }
}
