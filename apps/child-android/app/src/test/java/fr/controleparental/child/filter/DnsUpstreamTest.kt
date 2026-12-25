package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsTestSupport.Owner
import fr.controleparental.child.filter.DnsTestSupport.Rr
import fr.controleparental.child.filter.DnsTestSupport.ip4
import fr.controleparental.child.filter.DnsTestSupport.query
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/**
 * LOT 23 — Amont rapide et sûr : course échelonnée, dernier bon serveur en tête,
 * oubli au changement de réseau, santé de l'amont.
 */
class DnsUpstreamTest {

    private val quad9 = InetAddress.getByAddress(byteArrayOf(9, 9, 9, 9))
    private val quad9b = InetAddress.getByAddress(ip4(149, 112, 112, 112))
    private val box = InetAddress.getByAddress(ip4(192, 168, 1, 1))
    private val own = InetAddress.getByAddress(ip4(10, 111, 0, 1))
    private val pool = Executors.newCachedThreadPool()

    @After fun tearDown() { pool.shutdownNow() }

    private val q = query("exemple.fr", DnsPacket.TYPE_A, 0x4242)
    private fun ok(query: ByteArray) = DnsTestSupport.response(query, listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 60, ip4(1, 2, 3, 4))))
    private fun valid(resp: ByteArray) = DnsResolverCore.matches(q, resp)

    /** Serveur factice : délai de réponse, ou muet (null), ou réponse fournie. */
    private class Fake(val behaviour: Map<InetAddress, Pair<Long, ((ByteArray) -> ByteArray?)?>>) : UpstreamRace.Transport {
        val asked: MutableList<InetAddress> = Collections.synchronizedList(ArrayList())
        override fun exchange(query: ByteArray, server: InetAddress): ByteArray? {
            asked.add(server)
            val (delay, answer) = behaviour[server] ?: return null
            Thread.sleep(delay)
            return answer?.invoke(query)
        }
    }

    private fun timed(block: () -> UpstreamRace.Win?): Pair<UpstreamRace.Win?, Long> {
        val t0 = System.nanoTime()
        val r = block()
        return r to (System.nanoTime() - t0) / 1_000_000
    }

    @Test
    fun aFastFirstServerIsTheOnlyOneAsked() {
        val fake = Fake(mapOf(quad9 to (10L to ::ok), quad9b to (10L to ::ok), box to (10L to ::ok)))
        val win = UpstreamRace(fake, pool).exchange(q, listOf(quad9, quad9b, box), ::valid)!!
        assertEquals(quad9, win.server)
        Thread.sleep(400)
        assertEquals("aucune requête envoyée ailleurs", listOf(quad9), fake.asked.toList())
    }

    @Test
    fun aSilentQuad9NoLongerCostsFourSeconds() {
        // AVANT : Quad9 (2 s) puis 149.112.112.112 (2 s) en série → ≥ 4 s avant le DNS de la box,
        // soit l'abandon du résolveur d'Android (~5 s).
        val fake = Fake(mapOf(quad9 to (5_000L to null), quad9b to (5_000L to null), box to (20L to ::ok)))
        val (win, ms) = timed { UpstreamRace(fake, pool).exchange(q, listOf(quad9, quad9b, box), ::valid) }
        assertEquals(box, win!!.server)
        assertTrue("réponse de la box en $ms ms (< 1,5 s attendu)", ms < 1_500)
    }

    @Test
    fun aServerThatFailsAtOnceStartsTheNextWithoutWaitingTheStagger() {
        val fake = Fake(mapOf(quad9 to (0L to { _: ByteArray -> null }), quad9b to (10L to ::ok)))
        val (win, ms) = timed { UpstreamRace(fake, pool, staggerMs = 2_000).exchange(q, listOf(quad9, quad9b), ::valid) }
        assertEquals(quad9b, win!!.server)
        assertTrue("$ms ms", ms < 1_000)
    }

    @Test
    fun aSpoofedOrForeignAnswerNeverWins() {
        val other = query("autre.fr", DnsPacket.TYPE_A, 0x4242)
        val fake = Fake(mapOf(quad9 to (0L to { _: ByteArray -> ok(other) }), quad9b to (50L to ::ok)))
        val win = UpstreamRace(fake, pool).exchange(q, listOf(quad9, quad9b), ::valid)!!
        assertEquals(quad9b, win.server)
    }

    @Test
    fun aServfailIsOnlyAFallbackWhenNobodyDoesBetter() {
        val servfail = { query: ByteArray -> DnsTestSupport.response(query, emptyList(), DnsPacket.RCODE_SERVFAIL) }
        val better = Fake(mapOf(quad9 to (0L to servfail), quad9b to (30L to ::ok)))
        val w1 = UpstreamRace(better, pool).exchange(q, listOf(quad9, quad9b), ::valid)!!
        assertEquals(quad9b, w1.server)
        assertTrue(w1.conclusive)

        val onlyServfail = Fake(mapOf(quad9 to (0L to servfail), quad9b to (0L to null)))
        val w2 = UpstreamRace(onlyServfail, pool).exchange(q, listOf(quad9, quad9b), ::valid)!!
        assertEquals(quad9, w2.server)
        assertFalse(w2.conclusive)
    }

    @Test
    fun everythingSilentGivesUpWithinTheDeadline() {
        val fake = Fake(mapOf(quad9 to (10_000L to null), quad9b to (10_000L to null), box to (10_000L to null)))
        // Le troisième serveur est interrogé à 600 ms (deux échelons de 300 ms) : la limite est plus
        // loin, sinon la course peut se terminer avant que son fil d'exécution ait démarré.
        val (win, ms) = timed { UpstreamRace(fake, pool, deadlineMs = 900).exchange(q, listOf(quad9, quad9b, box), ::valid) }
        assertNull(win)
        assertTrue("$ms ms", ms in 850..1_500)
        assertEquals("tous les serveurs ont été essayés", setOf(quad9, quad9b, box), fake.asked.toSet())
    }

    @Test
    fun aSaturatedExecutorCountsAsAFailureNotACrash() {
        val refusing = java.util.concurrent.Executor { throw RejectedExecutionException("plein") }
        assertNull(UpstreamRace(Fake(emptyMap()), refusing).exchange(q, listOf(quad9, quad9b), ::valid))
        assertNull(UpstreamRace(Fake(emptyMap()), pool).exchange(q, emptyList(), ::valid))
    }

    // ------------------------------------------------------------- ordre : dernier bon serveur

    @Test
    fun theLastServerThatAnsweredGoesFirstForTenMinutesThenQuad9IsBack() {
        var now = 0L
        val order = UpstreamOrder({ now })
        val defaults = listOf(quad9, quad9b, box)
        assertEquals(defaults, order.order(defaults))
        order.onAnswered(box)
        assertEquals(listOf(box, quad9, quad9b), order.order(defaults))
        now += UpstreamOrder.PREFER_FOR_MS
        assertEquals("Quad9 revient en tête (blocage des sites malveillants)", defaults, order.order(defaults))
    }

    @Test
    fun aNetworkChangeForgetsTheLastGoodServer() {
        val order = UpstreamOrder({ 0L })
        order.onAnswered(box)
        order.forget()
        assertEquals(listOf(quad9, quad9b, box), order.order(listOf(quad9, quad9b, box)))
    }

    @Test
    fun aPreferredServerThatIsNoLongerACandidateIsIgnored() {
        val order = UpstreamOrder({ 0L })
        order.onAnswered(box)                         // la box d'un réseau quitté
        assertEquals(listOf(quad9, quad9b), order.order(listOf(quad9, quad9b)))
    }

    @Test
    fun candidatesHaveNoDuplicateAndNeverOurOwnResolver() {
        val list = UpstreamOrder.candidates(quad9, quad9b, listOf(box, quad9, own), isOwn = { it == own })
        assertEquals(listOf(quad9, quad9b, box), list)
        assertEquals(listOf(box), UpstreamOrder.candidates(null, null, listOf(box), isOwn = { false }))
    }

    // ------------------------------------------------------------- santé

    @Test
    fun healthCountsCompleteFailuresSinceTheLastAnswer() {
        var now = 100L
        val h = UpstreamHealth { now }
        assertEquals(100L, h.lastOkAt)
        now = 200; h.onFailure(); h.onFailure()
        assertEquals(2, h.failuresSinceOk)
        now = 300; h.onAnswer()
        assertEquals(0, h.failuresSinceOk)
        assertEquals(300L, h.lastOkAt)
        now = 400; h.onFailure(); h.restart()
        assertEquals(0, h.failuresSinceOk)
        assertEquals(400L, h.lastOkAt)
        assertNotNull(h)
    }
}
