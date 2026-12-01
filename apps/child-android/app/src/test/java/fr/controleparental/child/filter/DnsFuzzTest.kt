package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsTestSupport.Owner
import fr.controleparental.child.filter.DnsTestSupport.Rr
import fr.controleparental.child.filter.DnsTestSupport.ip4
import fr.controleparental.child.filter.DnsTestSupport.ip6
import fr.controleparental.child.filter.DnsTestSupport.query
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Random

/**
 * Robustesse : tout ce qui arrive du tunnel ou du résolveur amont est hostile
 * jusqu'à preuve du contraire. Graine FIXE (13) : un échec se rejoue à l'identique.
 * Aucune lecture ne doit lever d'exception (le service tournerait en boucle ou
 * s'arrêterait), quel que soit le message.
 */
class DnsFuzzTest {

    private val rounds = 100_000

    private val seedQueries: List<ByteArray> = listOf(
        query("www.google.com", DnsPacket.TYPE_A), query("exemple.fr", DnsPacket.TYPE_AAAA),
        query("youtubei.googleapis.com", DnsPacket.TYPE_HTTPS), query("a.b.c.d.exemple.org", 16),
        query("dns.google", DnsPacket.TYPE_A), query("", DnsPacket.TYPE_A),
        query("x".repeat(63) + ".fr", DnsPacket.TYPE_A),
        (query("exemple.com", DnsPacket.TYPE_A) + byteArrayOf(0, 0, 41, 0x04, 0xD0.toByte(), 0, 0, 0, 0, 0, 0)).also { it[11] = 1 },
    )

    private val seedResponses: List<ByteArray> = listOf(
        DnsTestSupport.response(
            query("forcesafesearch.google.com", DnsPacket.TYPE_A),
            listOf(
                Rr(Owner.Question, DnsPacket.TYPE_CNAME, 600, DnsPacket.encodeName("vip.l.google.com")!!),
                Rr(Owner.Name("vip.l.google.com"), DnsPacket.TYPE_A, 120, ip4(216, 239, 38, 120)),
                Rr(Owner.Pointer(12), DnsPacket.TYPE_A, 90, ip4(216, 239, 38, 121)),
            ),
        ),
        DnsTestSupport.response(query("www.youtube.com", DnsPacket.TYPE_AAAA), listOf(Rr(Owner.Question, DnsPacket.TYPE_AAAA, 60, ip6(1)))),
        DnsTestSupport.response(query("exemple.fr", DnsPacket.TYPE_A), emptyList(), rcode = DnsPacket.RCODE_NXDOMAIN),
    )

    private val seedPackets: List<ByteArray> = listOf(
        IpUdp.build(byteArrayOf(10, 111, 0, 2), 40000, byteArrayOf(10, 111, 0, 1), 53, seedQueries[0]),
        IpUdp.build(ByteArray(16).also { it[0] = 0xFD.toByte() }, 40001, ByteArray(16).also { it[0] = 0xFD.toByte(); it[15] = 1 }, 53, seedQueries[1]),
        tcpSyn(byteArrayOf(10, 111, 0, 2), byteArrayOf(10, 111, 0, 1), 53),
        tcpSyn(ByteArray(16).also { it[0] = 0xFD.toByte() }, ByteArray(16).also { it[0] = 0xFD.toByte(); it[15] = 1 }, 853),
    )

    private fun tcpSyn(src: ByteArray, dst: ByteArray, port: Int): ByteArray {
        val v6 = src.size == 16
        val ip = if (v6) 40 else 20
        val p = ByteArray(ip + 20)
        if (v6) { p[0] = 0x60; DnsPacket.setU16(p, 4, 20); p[6] = 6; p[7] = 64; src.copyInto(p, 8); dst.copyInto(p, 24) }
        else { p[0] = 0x45; DnsPacket.setU16(p, 2, p.size); p[8] = 64; p[9] = 6; src.copyInto(p, 12); dst.copyInto(p, 16) }
        DnsPacket.setU16(p, ip, 40000); DnsPacket.setU16(p, ip + 2, port)
        p[ip + 12] = 0x50; p[ip + 13] = 0x02
        return p
    }

    private fun Random.bytes(max: Int): ByteArray = ByteArray(nextInt(max + 1)).also { nextBytes(it) }

    /** Mutation d'un message valide : octets changés, coupé, rallongé, pointeurs de compression semés… */
    private fun Random.mutate(seed: ByteArray): ByteArray {
        var b = seed.copyOf()
        repeat(1 + nextInt(4)) {
            when (nextInt(7)) {
                0 -> if (b.isNotEmpty()) b[nextInt(b.size)] = nextInt(256).toByte()
                1 -> if (b.isNotEmpty()) b = b.copyOf(nextInt(b.size))
                2 -> b += bytes(40)
                3 -> if (b.size > 1) { val i = nextInt(b.size - 1); b[i] = (0xC0 or nextInt(64)).toByte(); b[i + 1] = nextInt(256).toByte() }
                4 -> if (b.size >= 12) DnsPacket.setU16(b, 4 + 2 * nextInt(4), if (nextBoolean()) nextInt(4) else nextInt(65536))
                5 -> if (b.isNotEmpty()) b[nextInt(b.size)] = (nextInt(64)).toByte()          // longueur d'étiquette
                else -> if (b.size > 2) { val i = nextInt(b.size); val j = nextInt(b.size); b[i] = b[j] }
            }
        }
        return b
    }

    private fun Random.sample(seeds: List<ByteArray>): ByteArray =
        if (nextInt(3) == 0) bytes(600) else mutate(seeds[nextInt(seeds.size)])

    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    private inline fun noThrow(what: String, input: ByteArray, block: () -> Unit) {
        try { block() } catch (t: Throwable) { throw AssertionError("$what a levé ${t.javaClass.simpleName} sur ${hex(input)}", t) }
    }

    @Test
    fun dnsReadersNeverThrow() {
        val rnd = Random(13)
        var questions = 0
        var answers = 0
        repeat(rounds) {
            val m = rnd.sample(seedQueries + seedResponses)
            noThrow("parseQuestion", m) { DnsPacket.parseQuestion(m)?.let { questions++ } }
            val off = rnd.nextInt(m.size + 4) - 2
            noThrow("readName($off)", m) { DnsPacket.readName(m, off) }
            noThrow("parseAnswers", m) { DnsPacket.parseAnswers(m)?.let { answers += it.records.size } }
            noThrow("extractAddresses", m) { DnsPacket.extractAddresses(m, DnsPacket.TYPE_A); DnsPacket.extractAddresses(m, DnsPacket.TYPE_AAAA) }
            noThrow("en-tête", m) { DnsPacket.opcode(m); DnsPacket.id(m); DnsPacket.rcode(m); DnsPacket.isResponse(m); DnsPacket.isTruncated(m) }
            noThrow("réponses d'erreur", m) { DnsPacket.buildFormErr(m); DnsPacket.buildNotImp(m) }
            noThrow("sameQuestion", m) { DnsPacket.sameQuestion(seedQueries[0], m); DnsPacket.sameQuestion(m, seedResponses[0]) }
        }
        assertTrue("le fuzz atteint bien des questions lisibles ($questions)", questions > rounds / 10)
        assertTrue("… et des enregistrements lisibles ($answers)", answers > rounds / 10)
    }

    @Test
    fun packetReadersNeverThrow() {
        val rnd = Random(13)
        var udp = 0
        var syn = 0
        repeat(rounds) {
            val p = rnd.sample(seedPackets)
            // Longueur lue : le plus souvent celle du paquet, parfois n'importe laquelle.
            val len = if (rnd.nextInt(4) == 0) rnd.nextInt(p.size + 3) - 1 else p.size
            noThrow("IpUdp.parse($len)", p) { IpUdp.parse(p, len)?.let { udp++ } }
            noThrow("IpTcp.parseSyn($len)", p) { IpTcp.parseSyn(p, len)?.let { IpTcp.buildRst(it); syn++ } }
        }
        assertTrue("datagrammes lisibles : $udp", udp > rounds / 20)
        assertTrue("SYN lisibles : $syn", syn > rounds / 20)
    }

    @Test
    fun resolverNeverThrowsAndNeverAnswersBeside() {
        val rnd = Random(13)
        // Amont hostile : rien, du bruit, une réponse valide, abîmée, ou usurpée.
        val upstream = DnsResolverCore.Upstream { q ->
            val ok = if (DnsPacket.parseQuestion(q) != null) {
                DnsTestSupport.response(q, listOf(Rr(Owner.Question, DnsPacket.TYPE_A, rnd.nextInt(5000).toLong(), ip4(1, 2, 3, 4))))
            } else q
            when (rnd.nextInt(6)) {
                0 -> null
                1 -> rnd.bytes(300)
                2, 3 -> ok
                4 -> rnd.mutate(ok)
                else -> rnd.mutate(seedResponses[rnd.nextInt(seedResponses.size)]).also { if (it.size >= 2) { it[0] = q[0]; it[1] = q[1] } }
            }
        }
        val rules = listOf(FilterRuleData("youtube.com", "block"), FilterRuleData("lumni.fr", "allow"))
        val cores = listOf(
            DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), upstream),
            DnsResolverCore(DnsFilterEngine(FilterConfig.of(FilterPolicyData.SAFE_DEFAULT.copy(whitelistOnly = true, youtubeRestriction = "strict"), rules)), upstream),
        )
        var answered = 0
        repeat(rounds) { n ->
            val q = rnd.sample(seedQueries)
            val core = cores[n % cores.size]
            noThrow("handle", q) {
                val out = core.handle(q)
                val r = out.response ?: return@noThrow
                answered++
                assertTrue("une réponse, pas une requête : ${hex(q)}", DnsPacket.isResponse(r))
                assertEquals("même identifiant que la requête : ${hex(q)}", DnsPacket.id(q), DnsPacket.id(r))
            }
        }
        assertTrue("réponses produites : $answered", answered > rounds / 10)
    }
}
