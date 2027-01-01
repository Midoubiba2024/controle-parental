package fr.controleparental.child.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * LOT 24 — Appuis répétés sur « SOS » (constat du 10/12/2026 : trois appuis en 11 s,
 * trois épisodes actifs). Un appui pendant un SOS en cours réutilise CE SOS (renvoyé
 * sous le même identifiant) ; rien ne bloque ni ne retarde jamais un SOS.
 */
class SosRepeatTest {

    private fun decide(
        local: String? = "sosA",
        inWindow: Boolean = true,
        resolved: Boolean = false,
        failed: String? = null,
        certain: Set<String> = emptySet(),
    ) = SosRepeat.decide(local, inWindow, resolved, failed, certain)

    @Test
    fun `premier appui sans SOS en cours - nouvel épisode`() {
        assertEquals(SosRepeat.Decision.New, decide(local = null))
        assertEquals(SosRepeat.Decision.New, decide(local = ""))
    }

    @Test
    fun `appuis rapprochés pendant un SOS en cours - le même épisode, jamais un deuxième`() {
        // Les trois appuis du constat (19:27:44, 19:27:53, 19:27:55) : le 2e et le 3e réutilisent le 1er.
        repeat(2) { assertEquals(SosRepeat.Decision.Reuse("sosA"), decide()) }
    }

    @Test
    fun `SOS hors de sa fenêtre ou clos - nouvel épisode`() {
        assertEquals("fenêtre de diffusion terminée (ou redémarrage)", SosRepeat.Decision.New, decide(inWindow = false))
        assertEquals("clos par un parent ou par l'enfant", SosRepeat.Decision.New, decide(resolved = true))
    }

    @Test
    fun `envoi incertain (hors ligne) - renvoi immédiat sous le même identifiant`() {
        assertEquals(SosRepeat.Decision.Retry("sosA"), decide(failed = "sosA"))
        // L'échec affiché d'un AUTRE SOS ne change rien au SOS en cours.
        assertEquals(SosRepeat.Decision.Reuse("sosA"), decide(failed = "sosX"))
    }

    @Test
    fun `refus certain du SOS en cours - nouvel épisode`() {
        assertEquals(SosRepeat.Decision.New, decide(certain = setOf("sosA")))
        assertEquals(SosRepeat.Decision.New, decide(failed = "sosA", certain = setOf("sosA")))
    }

    @Test
    fun `SOS réutilisé mais clos côté serveur - un nouveau part aussitôt`() {
        fun snap(status: String, ended: Boolean = false) = SosDelivery.Read.Ok(
            SosDelivery.Snapshot(status = status, notified = false, seen = false, acked = false, ended = ended, canNotify = null),
        )
        assertTrue(SosRepeat.newAfterReuse(snap("resolved")))
        assertTrue(SosRepeat.newAfterReuse(snap("active", ended = true)))
        assertFalse(SosRepeat.newAfterReuse(snap("active")))
        assertFalse(SosRepeat.newAfterReuse(snap("acked")))
        // Lecture impossible : on garde le SOS en cours (son renvoi vient d'être accepté).
        assertFalse(SosRepeat.newAfterReuse(SosDelivery.Read.Error))
        // Renvoi accepté mais SOS inconnu : effacé de l'historique par un parent, le serveur ignore
        // son identifiant. Garder l'ancien perdait l'alerte à chaque appui (vu le 01/01/2027, S20.3).
        assertTrue(SosRepeat.newAfterReuse(SosDelivery.Read.Absent))
    }

    @Test
    fun `message « déjà lancé » - affiché vingt secondes après le dernier appui répété`() {
        assertFalse(SosRepeat.noticeVisible(null, 1_000L))
        assertTrue(SosRepeat.noticeVisible(1_000L, 1_000L))
        assertTrue(SosRepeat.noticeVisible(1_000L, 1_000L + SosRepeat.NOTICE_MS - 1))
        assertFalse(SosRepeat.noticeVisible(1_000L, 1_000L + SosRepeat.NOTICE_MS))
        assertFalse("horloge incohérente : rien d'affiché", SosRepeat.noticeVisible(5_000L, 1_000L))
    }

    @Test
    fun `le geste SOS n'attend jamais rien et ne touche pas au 112`() {
        val src = File("src/main/java/fr/controleparental/child/ui/MyDataScreen.kt").readText()
        val sos = src.substringAfter("override fun sos() {").substringBefore("override fun dial(")
        assertFalse("aucun délai dans le geste SOS", sos.contains("delay("))
        assertFalse("le geste SOS ne compose jamais rien", sos.contains("dial(") || sos.contains("EMERGENCY_NUMBER"))
        // Toutes les branches lancent l'envoi (nouveau, renvoi, réutilisation) sans condition supplémentaire.
        assertTrue(sos.contains("SosRepeat.Decision.New -> scope.launch { sendNewSos() }"))
        assertTrue(sos.contains("locationRepo.resendSos(context, decision.id)"))
        // Le renvoi réutilise l'upsert idempotent sur l'identifiant (jamais un 2e épisode).
        val repo = File("src/main/java/fr/controleparental/child/location/LocationRepository.kt").readText()
        val resend = repo.substringAfter("suspend fun resendSos(").substringBefore("\n    }\n")
        assertTrue(resend.contains("onConflict = \"id\", ignoreDuplicates = true"))
        assertFalse("le renvoi ne crée jamais d'identifiant", resend.contains("randomUUID"))
    }
}
