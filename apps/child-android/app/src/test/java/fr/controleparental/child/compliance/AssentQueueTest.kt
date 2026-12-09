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
}
