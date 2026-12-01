package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsTestSupport.Owner
import fr.controleparental.child.filter.DnsTestSupport.Rr
import fr.controleparental.child.filter.DnsTestSupport.ip4
import fr.controleparental.child.filter.DnsTestSupport.ip6
import fr.controleparental.child.filter.DnsTestSupport.query
import fr.controleparental.child.filter.DnsTestSupport.response
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DnsPacketTest {

    // ------------------------------------------------------------- lecture de la question

    @Test
    fun readsNameTypeAndClass() {
        val q = DnsPacket.parseQuestion(query("www.Example.COM", DnsPacket.TYPE_AAAA))!!
        assertEquals("www.example.com", q.name)        // insensible à la casse (0x20)
        assertEquals(DnsPacket.TYPE_AAAA, q.qtype)
        assertEquals(DnsPacket.CLASS_IN, q.qclass)
        assertEquals(12 + 17 + 4, q.questionEnd)
    }

    @Test
    fun keepsWhatFollowsTheQuestionOutOfIt() {
        // Requête suivie d'un enregistrement EDNS (OPT) : la question s'arrête avant.
        val base = query("example.com", DnsPacket.TYPE_A)
        val withOpt = base + byteArrayOf(0, 0, 41, 0x04, 0xD0.toByte(), 0, 0, 0, 0, 0, 0)
        withOpt[11] = 1                                 // ARCOUNT = 1
        assertEquals(base.size, DnsPacket.parseQuestion(withOpt)!!.questionEnd)
    }

    @Test
    fun rejectsUnreadableQueries() {
        val ok = query("example.com", DnsPacket.TYPE_A)
        assertNull("trop court", DnsPacket.parseQuestion(ok.copyOf(11)))
        assertNull("nom coupé", DnsPacket.parseQuestion(ok.copyOf(18)))
        assertNull("type coupé", DnsPacket.parseQuestion(ok.copyOf(ok.size - 3)))
        assertNull("aucune question", DnsPacket.parseQuestion(ok.copyOf().also { it[5] = 0 }))
        assertNull("deux questions", DnsPacket.parseQuestion(ok.copyOf().also { it[5] = 2 }))
        assertNull("opcode non standard", DnsPacket.parseQuestion(ok.copyOf().also { it[2] = 0x28 }))
        assertNull("nom compressé", DnsPacket.parseQuestion(ok.copyOf().also { it[12] = 0xC0.toByte() }))
    }

    @Test
    fun rejectsOverlongNames() {
        val label = "a".repeat(63)
        assertNotNull(DnsPacket.buildQuery(1, "$label.$label.$label.com", DnsPacket.TYPE_A))
        assertNull("étiquette de 64 octets", DnsPacket.encodeName("a".repeat(64) + ".com"))
        assertNull("nom de plus de 253 octets", DnsPacket.encodeName("$label.$label.$label.$label.com"))
        assertNull("étiquette vide", DnsPacket.encodeName("a..com"))
    }

    // ------------------------------------------------------------- noms compressés

    @Test
    fun followsCompressionPointers() {
        val q = query("www.example.com", DnsPacket.TYPE_A)
        // CNAME dont la cible est « safe » + pointeur vers « example.com » (offset 16).
        val cnameRdata = byteArrayOf(4, 's'.code.toByte(), 'a'.code.toByte(), 'f'.code.toByte(), 'e'.code.toByte(), 0xC0.toByte(), 16)
        val msg = response(q, listOf(Rr(Owner.Question, DnsPacket.TYPE_CNAME, 60, cnameRdata)))
        val rdataOffset = msg.size - cnameRdata.size
        val (name, next) = DnsPacket.readName(msg, rdataOffset)!!
        assertEquals("safe.example.com", name)
        assertEquals("la position suivante est celle du flux d'origine", msg.size, next)
        assertEquals("example.com", DnsPacket.readName(msg, 16)!!.first)
    }

    @Test
    fun refusesPointerLoopsAndForwardPointers() {
        val q = query("a.com", DnsPacket.TYPE_A)
        val selfLoop = q + byteArrayOf(0xC0.toByte(), q.size.toByte())
        assertNull("pointeur sur lui-même", DnsPacket.readName(selfLoop, q.size))
        val forward = q + byteArrayOf(0xC0.toByte(), (q.size + 2).toByte(), 1, 'a'.code.toByte(), 0)
        assertNull("pointeur vers l'avant", DnsPacket.readName(forward, q.size))
        assertNull("pointeur hors message", DnsPacket.readName(q + byteArrayOf(0xC0.toByte()), q.size))
        assertNull("étiquette de type réservé", DnsPacket.readName(q + byteArrayOf(0x40, 0), q.size))
    }

    // ------------------------------------------------------------- lecture des réponses

    @Test
    fun extractsAddressesBehindACnameChain() {
        val q = query("forcesafesearch.google.com", DnsPacket.TYPE_A)
        val msg = response(
            q,
            listOf(
                Rr(Owner.Question, DnsPacket.TYPE_CNAME, 600, DnsPacket.encodeName("vip.l.google.com")!!),
                Rr(Owner.Name("vip.l.google.com"), DnsPacket.TYPE_A, 120, ip4(216, 239, 38, 120)),
                Rr(Owner.Name("vip.l.google.com"), DnsPacket.TYPE_A, 90, ip4(216, 239, 38, 121)),
            ),
        )
        val a = DnsPacket.extractAddresses(msg, DnsPacket.TYPE_A)!!
        assertEquals(2, a.rdatas.size)
        assertArrayEquals(ip4(216, 239, 38, 120), a.rdatas[0])
        assertEquals("durée de vie = la plus courte des adresses", 90, a.ttlSeconds)
        assertTrue("aucune adresse IPv6 dans cette réponse", DnsPacket.extractAddresses(msg, DnsPacket.TYPE_AAAA)!!.rdatas.isEmpty())
    }

    @Test
    fun ignoresAddressesOfTheWrongSize() {
        val q = query("x.example", DnsPacket.TYPE_AAAA)
        val msg = response(q, listOf(Rr(Owner.Question, DnsPacket.TYPE_AAAA, 60, ip4(1, 2, 3, 4)), Rr(Owner.Question, DnsPacket.TYPE_AAAA, 60, ip6(7))))
        assertEquals(1, DnsPacket.extractAddresses(msg, DnsPacket.TYPE_AAAA)!!.rdatas.size)
    }

    @Test
    fun unusableUpstreamAnswersGiveNoAddresses() {
        val q = query("x.example", DnsPacket.TYPE_A)
        val a = listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 60, ip4(1, 2, 3, 4)))
        assertNull("réponse d'erreur", DnsPacket.extractAddresses(response(q, a, rcode = DnsPacket.RCODE_SERVFAIL), DnsPacket.TYPE_A))
        assertNull("réponse TRONQUÉE (bit TC)", DnsPacket.extractAddresses(response(q, a, truncated = true), DnsPacket.TYPE_A))
        val full = response(q, a)
        assertNull("message coupé au milieu d'un enregistrement", DnsPacket.extractAddresses(full.copyOf(full.size - 2), DnsPacket.TYPE_A))
        assertNull("une requête n'est pas une réponse", DnsPacket.extractAddresses(q, DnsPacket.TYPE_A))
    }

    @Test
    fun cutMessageYieldsWhatWasReadAndSaysSo() {
        val q = query("x.example", DnsPacket.TYPE_A)
        val full = response(q, listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 60, ip4(1, 2, 3, 4)), Rr(Owner.Question, DnsPacket.TYPE_A, 60, ip4(5, 6, 7, 8))))
        val cut = DnsPacket.parseAnswers(full.copyOf(full.size - 1))!!
        assertFalse(cut.complete)
        assertEquals(1, cut.records.size)
        assertTrue(DnsPacket.parseAnswers(full)!!.complete)
    }

    // ------------------------------------------------------------- construction des réponses

    @Test
    fun nxDomainEchoesTheQuestionAndNothingElse() {
        val q = query("bad.example", DnsPacket.TYPE_A, id = 0xBEEF)
        val r = DnsPacket.buildNxDomain(q, DnsPacket.parseQuestion(q)!!)
        assertEquals(0xBEEF, DnsPacket.id(r))
        assertTrue(DnsPacket.isResponse(r))
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(r))
        assertEquals("bad.example", DnsPacket.parseQuestion(r.copyOf().also { it[2] = 0x01 })!!.name)
        assertEquals(0, DnsPacket.parseAnswers(r)!!.records.size)
        assertEquals("RD recopié", 0x01, r[2].toInt() and 0x01)
    }

    @Test
    fun repliesDropTheEdnsRecordAndItsCount() {
        val base = query("example.com", DnsPacket.TYPE_A)
        val withOpt = (base + byteArrayOf(0, 0, 41, 0x04, 0xD0.toByte(), 0, 0, 0, 0, 0, 0)).also { it[11] = 1 }
        val r = DnsPacket.buildNoData(withOpt, DnsPacket.parseQuestion(withOpt)!!)
        assertEquals(base.size, r.size)
        assertEquals("ARCOUNT remis à zéro", 0, DnsPacket.u16(r, 10))
        assertEquals(DnsPacket.RCODE_OK, DnsPacket.rcode(r))
    }

    @Test
    fun addressAnswerIsACompleteValidResponse() {
        val q = query("www.google.com", DnsPacket.TYPE_A, id = 7)
        val r = DnsPacket.buildAddressAnswer(q, DnsPacket.parseQuestion(q)!!, listOf(ip4(216, 239, 38, 120), ip4(216, 239, 38, 121)), 300)
        assertEquals(7, DnsPacket.id(r))
        assertEquals(DnsPacket.RCODE_OK, DnsPacket.rcode(r))
        assertFalse(DnsPacket.isTruncated(r))
        val answers = DnsPacket.parseAnswers(r)!!
        assertTrue(answers.complete)
        assertEquals(2, answers.records.size)
        for (rec in answers.records) {
            assertEquals("la réponse porte le nom DEMANDÉ", "www.google.com", rec.name)
            assertEquals(DnsPacket.TYPE_A, rec.type)
            assertEquals(300, rec.ttl)
        }
        // Relue comme une réponse amont, elle redonne les mêmes adresses.
        val back = DnsPacket.extractAddresses(r, DnsPacket.TYPE_A)!!
        assertArrayEquals(ip4(216, 239, 38, 121), back.rdatas[1])
    }

    @Test
    fun ipv6AddressAnswer() {
        val q = query("www.youtube.com", DnsPacket.TYPE_AAAA)
        val r = DnsPacket.buildAddressAnswer(q, DnsPacket.parseQuestion(q)!!, listOf(ip6(1)), 60)
        val rec = DnsPacket.parseAnswers(r)!!.records.single()
        assertEquals(DnsPacket.TYPE_AAAA, rec.type)
        assertArrayEquals(ip6(1), rec.rdata)
    }

    @Test
    fun truncatedReplyCarriesTheTcBit() {
        val q = query("big.example", DnsPacket.TYPE_A)
        val r = DnsPacket.buildTruncated(q, DnsPacket.parseQuestion(q)!!)
        assertTrue(DnsPacket.isTruncated(r))
        assertEquals(0, DnsPacket.parseAnswers(r)!!.records.size)
    }

    @Test
    fun formErrNeedsOnlyAHeader() {
        val broken = query("example.com", DnsPacket.TYPE_A, id = 0x4242).copyOf(15)
        val r = DnsPacket.buildFormErr(broken)!!
        assertEquals(12, r.size)
        assertEquals(0x4242, DnsPacket.id(r))
        assertEquals(DnsPacket.RCODE_FORMERR, DnsPacket.rcode(r))
        assertNull(DnsPacket.buildFormErr(ByteArray(5)))
    }

    @Test
    fun opcodeIsRead() {
        val q = query("example.com", DnsPacket.TYPE_A)
        assertEquals(0, DnsPacket.opcode(q))
        assertEquals("STATUS", 2, DnsPacket.opcode(q.copyOf().also { it[2] = 0x11 }))
        assertEquals("UPDATE, avec QR", 5, DnsPacket.opcode(q.copyOf().also { it[2] = (0x80 or (5 shl 3)).toByte() }))
        assertEquals(15, DnsPacket.opcode(q.copyOf().also { it[2] = 0x78 }))
        assertEquals("en-tête incomplet", -1, DnsPacket.opcode(ByteArray(11)))
    }

    @Test
    fun notImpNeedsOnlyAHeaderAndEchoesTheOpcode() {
        val q = query("example.com", DnsPacket.TYPE_A, id = 0x2424).also { it[2] = ((4 shl 3) or 0x01).toByte() }
        val r = DnsPacket.buildNotImp(q)!!
        assertEquals(12, r.size)
        assertEquals(0x2424, DnsPacket.id(r))
        assertTrue(DnsPacket.isResponse(r))
        assertEquals(DnsPacket.RCODE_NOTIMP, DnsPacket.rcode(r))
        assertEquals(4, DnsPacket.opcode(r))
        assertEquals("RD recopié", 0x01, r[2].toInt() and 0x01)
        for (off in intArrayOf(4, 6, 8, 10)) assertEquals("compteur $off à zéro", 0, DnsPacket.u16(r, off))
        assertNull(DnsPacket.buildNotImp(ByteArray(11)))
    }

    @Test
    fun sameQuestionComparesNameTypeAndClass() {
        val q = query("www.example.com", DnsPacket.TYPE_A, id = 9)
        val ok = response(q, listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 60, ip4(1, 2, 3, 4))))
        assertTrue(DnsPacket.sameQuestion(q, ok))
        assertTrue("casse différente (0x20)", DnsPacket.sameQuestion(q, response(query("WWW.Example.COM", DnsPacket.TYPE_A, id = 9), emptyList())))
        assertFalse("autre nom", DnsPacket.sameQuestion(q, response(query("www.example.org", DnsPacket.TYPE_A, id = 9), emptyList())))
        assertFalse("autre type", DnsPacket.sameQuestion(q, response(query("www.example.com", DnsPacket.TYPE_AAAA, id = 9), emptyList())))
        val otherClass = ok.copyOf().also { it[q.size - 1] = 3 }      // classe CHAOS
        assertFalse("autre classe", DnsPacket.sameQuestion(q, otherClass))
        // Même texte, découpage différent : « www.example » en UNE étiquette.
        val oneLabel = byteArrayOf(11) + "www.example".toByteArray() + byteArrayOf(3) + "com".toByteArray() + byteArrayOf(0)
        val forged = q.copyOf(12) + oneLabel + q.copyOfRange(q.size - 4, q.size)
        assertEquals("www.example.com", DnsPacket.parseQuestion(forged)!!.name)
        assertFalse("étiquettes différentes", DnsPacket.sameQuestion(q, forged))
        assertFalse("réponse sans question", DnsPacket.sameQuestion(q, DnsPacket.buildFormErr(q)!!))
        assertFalse("illisible", DnsPacket.sameQuestion(q, ByteArray(5)))
        assertFalse(DnsPacket.sameQuestion(ByteArray(3), ok))
    }

    @Test
    fun builtQueryIsReadBack() {
        val q = DnsPacket.parseQuestion(DnsPacket.buildQuery(0xFFFF + 5, "restrict.youtube.com.", DnsPacket.TYPE_AAAA)!!)!!
        assertEquals("restrict.youtube.com", q.name)
        assertEquals(DnsPacket.TYPE_AAAA, q.qtype)
    }
}
