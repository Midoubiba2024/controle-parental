package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsTestSupport.Owner
import fr.controleparental.child.filter.DnsTestSupport.Rr
import fr.controleparental.child.filter.DnsTestSupport.ip4
import fr.controleparental.child.filter.DnsTestSupport.query
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** LOT 23 — Cache des réponses autorisées : borné par la durée de vie, plafonné, resservi proprement. */
class DnsAnswerCacheTest {

    private var now = 1_000_000L
    private val addr = ip4(93, 184, 216, 34)

    private fun answer(name: String, ttl: Long, id: Int = 0x1234, rcode: Int = 0, truncated: Boolean = false): ByteArray {
        val q = query(name, DnsPacket.TYPE_A, id)
        return DnsTestSupport.response(q, if (rcode == 0) listOf(Rr(Owner.Question, DnsPacket.TYPE_A, ttl, addr)) else emptyList(), rcode, truncated)
    }

    private fun question(q: ByteArray) = DnsPacket.parseQuestion(q)!!
    private fun ttlOf(resp: ByteArray) = DnsPacket.parseAnswers(resp)!!.records.single().ttl
    private fun cache() = DnsAnswerCache({ now })

    @Test
    fun aKeptAnswerIsServedWithTheIdAndQuestionOfTheNewQueryAndTheRemainingTtl() {
        val c = cache()
        val first = query("Exemple.FR", DnsPacket.TYPE_A, 0x1111)
        c.put(question(first), answer("exemple.fr", ttl = 120, id = 0x1111))
        now += 50_000
        val again = query("EXEMPLE.fr", DnsPacket.TYPE_A, 0x2222)
        val served = c.get(again, question(again))!!
        assertEquals(0x2222, DnsPacket.id(served))
        assertArrayEquals("la question (casse comprise) est celle de la nouvelle requête", again.copyOfRange(12, again.size), served.copyOfRange(12, again.size))
        assertEquals("120 s - 50 s écoulées", 70L, ttlOf(served))
        assertArrayEquals(addr, DnsPacket.parseAnswers(served)!!.records.single().rdata)
    }

    @Test
    fun theTtlIsCappedSoThatARuleChangeAppliesQuickly() {
        val c = cache()
        val q = query("exemple.fr", DnsPacket.TYPE_A)
        c.put(question(q), answer("exemple.fr", ttl = 86_400))
        assertEquals(DnsAnswerCache.MAX_TTL_S, ttlOf(c.get(q, question(q))!!))
        now += DnsAnswerCache.MAX_TTL_S * 1_000
        assertNull("au-delà de 5 min, plus servie comme fraîche", c.get(q, question(q)))
    }

    @Test
    fun errorsTruncatedAndEmptyAnswersAreNeverKept() {
        val c = cache()
        val q = query("exemple.fr", DnsPacket.TYPE_A)
        c.put(question(q), answer("exemple.fr", 60, rcode = DnsPacket.RCODE_SERVFAIL))
        c.put(question(q), answer("exemple.fr", 60, rcode = DnsPacket.RCODE_NXDOMAIN))
        c.put(question(q), answer("exemple.fr", 60, truncated = true))
        c.put(question(q), answer("exemple.fr", 0))
        assertEquals(0, c.size())
    }

    @Test
    fun anExpiredAnswerIsOnlyAvailableAsStaleWithAShortTtlForOneHour() {
        val c = cache()
        val q = query("exemple.fr", DnsPacket.TYPE_A)
        c.put(question(q), answer("exemple.fr", ttl = 60))
        now += 61_000
        assertNull(c.get(q, question(q)))
        assertEquals(DnsAnswerCache.STALE_TTL_S, ttlOf(c.stale(q, question(q))!!))
        now += DnsAnswerCache.STALE_MS
        assertNull("au-delà d'une heure, plus rien", c.stale(q, question(q)))
    }

    @Test
    fun theTypeIsPartOfTheKey() {
        val c = cache()
        val a = query("exemple.fr", DnsPacket.TYPE_A)
        c.put(question(a), answer("exemple.fr", 60))
        val aaaa = query("exemple.fr", DnsPacket.TYPE_AAAA)
        assertNull(c.get(aaaa, question(aaaa)))
        assertNotNull(c.get(a, question(a)))
    }

    @Test
    fun boundedAndClearedOnNetworkChange() {
        val c = DnsAnswerCache({ now }, maxEntries = 3)
        for (i in 1..5) {
            val q = query("s$i.exemple.fr", DnsPacket.TYPE_A)
            c.put(question(q), answer("s$i.exemple.fr", 60))
        }
        assertEquals(3, c.size())
        val oldest = query("s1.exemple.fr", DnsPacket.TYPE_A)
        assertNull("la plus ancienne est sortie", c.get(oldest, question(oldest)))
        c.clear()
        assertEquals(0, c.size())
    }

    @Test
    fun aClockGoingBackwardsForgetsTheEntry() {
        val c = cache()
        val q = query("exemple.fr", DnsPacket.TYPE_A)
        c.put(question(q), answer("exemple.fr", 60))
        now -= 10_000
        assertNull(c.get(q, question(q)))
    }

    @Test
    fun rewriteTtlsLeavesTheEdnsPseudoRecordAlone() {
        val q = query("exemple.fr", DnsPacket.TYPE_A)
        val base = answer("exemple.fr", 600)
        // Ajout d'un enregistrement OPT (type 41) en section additionnelle, « TTL » = drapeaux 0x00008000 (DO).
        val opt = byteArrayOf(0, 0, 41, 0x10, 0, 0, 0, 0x80.toByte(), 0, 0, 0)
        val withOpt = base + opt
        withOpt[11] = 1
        val out = DnsPacket.rewriteTtls(withOpt) { 5 }!!
        assertEquals(5L, ttlOf(out))
        assertArrayEquals("les drapeaux EDNS sont intacts", opt, out.copyOfRange(out.size - opt.size, out.size))
        assertNull("message tronqué : rien à resservir", DnsPacket.rewriteTtls(base.copyOf(base.size - 2)) { 5 })
        assertEquals(600L, DnsPacket.minAnswerTtl(base))
        assertNotNull(q)
    }
}
