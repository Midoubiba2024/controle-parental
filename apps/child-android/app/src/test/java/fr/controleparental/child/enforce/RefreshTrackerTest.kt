package fr.controleparental.child.enforce

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * LOT 17 (revue B1) — « Actualiser maintenant » ne bloque jamais le canal des
 * commandes : une commande « Faire sonner » relevée PENDANT un relevé lent est
 * traitée tout de suite (bien avant 15 s).
 */
class RefreshTrackerTest {

    @Before fun avant() = RefreshTracker.reset()
    @After fun apres() = RefreshTracker.reset()

    /** Une relève : traite les commandes dans l'ordre, comme CommandExecutor.processPending. */
    private fun releve(types: List<Pair<String, String>>, slowReport: () -> Unit, handled: MutableMap<String, Long>, t0: Long) {
        for ((id, type) in types) {
            val outcome = when (type) {
                "refresh_report" -> RefreshTracker.take(id) {
                    Thread { slowReport(); RefreshTracker.complete(id, CommandPolicy.Outcome.done(CommandPolicy.REPORT_SENT)) }.start()
                }
                else -> CommandPolicy.Outcome.done(CommandPolicy.RINGING)
            } ?: continue
            handled[id] = System.nanoTime() - t0
            assertTrue(outcome.status == CommandPolicy.STATUS_ACKED)
        }
    }

    @Test fun uneSonnerieArriveePendantUnReleveLentPasseTouteDeSuite() {
        val fin = CountDownLatch(1)
        val libere = CountDownLatch(1)
        val handled = linkedMapOf<String, Long>()
        val t0 = System.nanoTime()
        // Relevé « lent » : bloqué jusqu'à la fin de l'essai (simule 60 s de réseau).
        releve(listOf("R1" to "refresh_report", "S1" to "ring"), { libere.await(30, TimeUnit.SECONDS); fin.countDown() }, handled, t0)
        assertTrue("la sonnerie est traitée", handled.containsKey("S1"))
        assertTrue("… en moins de 15 s (ici : ${handled["S1"]!! / 1_000_000} ms)", handled["S1"]!! < TimeUnit.SECONDS.toNanos(1))
        assertFalse("l'actualisation n'est pas encore rapportée", handled.containsKey("R1"))
        assertTrue(RefreshTracker.running("R1"))
        // Relève suivante, relevé toujours en cours : pas relancé, rien de bloqué.
        var lancements = 0
        assertNull(RefreshTracker.take("R1") { lancements++ })
        assertEquals("un seul relevé par commande", 0, lancements)
        // Fin du relevé : compte rendu à la relève d'après.
        libere.countDown()
        assertTrue(fin.await(5, TimeUnit.SECONDS))
        Thread.sleep(50)
        assertEquals(CommandPolicy.Outcome.done(CommandPolicy.REPORT_SENT), RefreshTracker.take("R1") { lancements++ })
        assertEquals(0, lancements)
    }

    @Test fun etatTransitoireRelanceALaReleveSuivante() {
        var lancements = 0
        assertNull(RefreshTracker.take("R2") { lancements++ })
        RefreshTracker.complete("R2", null)        // notification sur le point de réapparaître
        assertNull(RefreshTracker.take("R2") { lancements++ })
        assertEquals(2, lancements)
    }

    @Test fun leRelevéNEstJamaisLanceSousLeVerrouDesCommandes() {
        val src = listOf("src/main/java", "app/src/main/java")
            .map { File(it, "fr/controleparental/child/enforce/CommandExecutor.kt") }
            .first { it.isFile }.readText()
        val branche = src.substringAfter("\"refresh_report\" ->").substringBefore("else -> CommandPolicy.Outcome.failed(CommandPolicy.UNSUPPORTED_COMMAND)")
        assertTrue("passe par RefreshTracker", branche.trimStart().startsWith("RefreshTracker.take(c.id)"))
        assertTrue("relevé lancé dans sa propre coroutine", branche.indexOf("refreshScope.launch") in 0 until branche.indexOf("ReportRunner.run"))
    }
}
