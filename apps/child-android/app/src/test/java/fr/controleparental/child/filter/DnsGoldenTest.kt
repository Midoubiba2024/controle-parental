package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsTestSupport.FakeUpstream
import fr.controleparental.child.filter.DnsTestSupport.Owner
import fr.controleparental.child.filter.DnsTestSupport.Rr
import fr.controleparental.child.filter.DnsTestSupport.ip4
import fr.controleparental.child.filter.DnsTestSupport.ip6
import fr.controleparental.child.filter.DnsTestSupport.query
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.xbill.DNS.AAAARecord
import org.xbill.DNS.ARecord
import org.xbill.DNS.DClass
import org.xbill.DNS.Flags
import org.xbill.DNS.Message
import org.xbill.DNS.Name
import org.xbill.DNS.Opcode
import org.xbill.DNS.Rcode
import org.xbill.DNS.Record
import org.xbill.DNS.Section
import org.xbill.DNS.Type
import java.net.InetAddress

/**
 * Vecteurs dorés : chaque réponse que NOUS fabriquons est relue par une
 * implémentation DNS indépendante et éprouvée (dnsjava, dépendance de test
 * seulement), et inversement nos lecteurs relisent des messages qu'elle fabrique.
 */
class DnsGoldenTest {

    private fun q(name: String, type: Int, id: Int) = query(name, type, id)
    private fun question(b: ByteArray) = DnsPacket.parseQuestion(b)!!

    /** Relit [wire] avec dnsjava et vérifie l'en-tête commun à toutes nos réponses. */
    private fun read(wire: ByteArray, id: Int, rcode: Int, tc: Boolean = false, rd: Boolean = true): Message {
        val m = Message(wire)
        val h = m.header
        assertEquals("id", id, h.getID())
        assertEquals("rcode", rcode, m.rcode)
        assertTrue("QR", h.getFlag(Flags.QR.toInt()))
        assertTrue("RA", h.getFlag(Flags.RA.toInt()))
        assertEquals("RD recopié", rd, h.getFlag(Flags.RD.toInt()))
        assertEquals("TC", tc, h.getFlag(Flags.TC.toInt()))
        assertFalse("AA", h.getFlag(Flags.AA.toInt()))
        assertEquals("aucune autorité", 0, h.getCount(Section.AUTHORITY))
        assertEquals("aucune donnée additionnelle (pas d'EDNS recopié)", 0, h.getCount(Section.ADDITIONAL))
        return m
    }

    private fun assertQuestion(m: Message, name: String, type: Int) {
        val qr = m.question!!
        assertEquals(Name.fromString("$name."), qr.name)
        assertEquals(type, qr.type)
        assertEquals(DClass.IN, qr.getDClass())
        assertEquals(1, m.header.getCount(Section.QUESTION))
    }

    @Test
    fun nxDomain() {
        val query = q("bloque.example", DnsPacket.TYPE_A, 0xBEEF)
        val m = read(DnsPacket.buildNxDomain(query, question(query)), 0xBEEF, Rcode.NXDOMAIN)
        assertQuestion(m, "bloque.example", Type.A)
        assertTrue(m.getSection(Section.ANSWER).isEmpty())
    }

    @Test
    fun noDataDropsTheEdnsRecordOfTheQuery() {
        val base = q("www.google.com", DnsPacket.TYPE_HTTPS, 0x0102)
        val withOpt = (base + byteArrayOf(0, 0, 41, 0x04, 0xD0.toByte(), 0, 0, 0, 0, 0, 0)).also { it[11] = 1 }
        assertEquals("la requête avec EDNS est lisible par dnsjava", 1, Message(withOpt).header.getCount(Section.ADDITIONAL))
        val m = read(DnsPacket.buildNoData(withOpt, question(withOpt)), 0x0102, Rcode.NOERROR)
        assertQuestion(m, "www.google.com", Type.HTTPS)
        assertTrue(m.getSection(Section.ANSWER).isEmpty())
    }

    @Test
    fun servFail() {
        val query = q("www.google.com", DnsPacket.TYPE_AAAA, 7)
        val m = read(DnsPacket.buildServFail(query, question(query)), 7, Rcode.SERVFAIL)
        assertQuestion(m, "www.google.com", Type.AAAA)
    }

    @Test
    fun truncated() {
        val query = q("gros.example", DnsPacket.TYPE_A, 0x1111)
        val m = read(DnsPacket.buildTruncated(query, question(query)), 0x1111, Rcode.NOERROR, tc = true)
        assertQuestion(m, "gros.example", Type.A)
        assertTrue(m.getSection(Section.ANSWER).isEmpty())
    }

    @Test
    fun formErrAndNotImpAreHeaderOnly() {
        val broken = q("exemple.fr", DnsPacket.TYPE_A, 0x4242).copyOf(15)
        val fe = read(DnsPacket.buildFormErr(broken)!!, 0x4242, Rcode.FORMERR)
        assertNull(fe.question)
        assertEquals(Opcode.QUERY, fe.header.opcode)

        val status = q("exemple.fr", DnsPacket.TYPE_A, 0x4343).also { it[2] = ((Opcode.STATUS shl 3) or 0x01).toByte() }
        val ni = read(DnsPacket.buildNotImp(status)!!, 0x4343, Rcode.NOTIMP)
        assertNull(ni.question)
        assertEquals("opcode recopié", Opcode.STATUS, ni.header.opcode)
        for (s in intArrayOf(Section.QUESTION, Section.ANSWER)) assertEquals(0, ni.header.getCount(s))
    }

    @Test
    fun addressAnswersAAndAaaa() {
        val qa = q("www.google.com", DnsPacket.TYPE_A, 0x0A0A)
        val a = read(DnsPacket.buildAddressAnswer(qa, question(qa), listOf(ip4(216, 239, 38, 120), ip4(216, 239, 38, 121)), 300), 0x0A0A, Rcode.NOERROR)
        assertQuestion(a, "www.google.com", Type.A)
        val ra = a.getSection(Section.ANSWER)
        assertEquals(2, ra.size)
        for (r in ra) {
            assertEquals("au nom DEMANDÉ", Name.fromString("www.google.com."), r.name)
            assertEquals(Type.A, r.type)
            assertEquals(DClass.IN, r.getDClass())
            assertEquals(300L, r.getTTL())
        }
        assertEquals(InetAddress.getByAddress(ip4(216, 239, 38, 121)), (ra[1] as ARecord).address)

        val q6 = q("m.youtube.com", DnsPacket.TYPE_AAAA, 0x0B0B)
        val six = read(DnsPacket.buildAddressAnswer(q6, question(q6), listOf(ip6(0x77)), 30), 0x0B0B, Rcode.NOERROR)
        val r6 = six.getSection(Section.ANSWER).single() as AAAARecord
        assertEquals(Name.fromString("m.youtube.com."), r6.name)
        assertEquals(30L, r6.getTTL())
        assertArrayEquals(ip6(0x77), r6.address.address)
    }

    @Test
    fun resolverAnswersEndToEnd() {
        val up = FakeUpstream().apply {
            zone["forcesafesearch.google.com" to DnsPacket.TYPE_A] = listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 3600, ip4(216, 239, 38, 120)))
            zone["forcesafesearch.google.com" to DnsPacket.TYPE_AAAA] = listOf(Rr(Owner.Question, DnsPacket.TYPE_AAAA, 10, ip6(0x78)))
        }
        val core = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), up)
        val a = read(core.handle(q("WWW.Google.fr", DnsPacket.TYPE_A, 0x0C0C)).response!!, 0x0C0C, Rcode.NOERROR)
        val rec = a.getSection(Section.ANSWER).single()
        assertEquals("la casse de la question est recopiée", "WWW.Google.fr.", rec.name.toString())
        assertEquals(DnsResolverCore.MAX_TTL_S, rec.getTTL())
        val six = read(core.handle(q("google.fr", DnsPacket.TYPE_AAAA, 0x0D0D)).response!!, 0x0D0D, Rcode.NOERROR)
        assertEquals(DnsResolverCore.MIN_TTL_S, six.getSection(Section.ANSWER).single().getTTL())
        read(core.handle(q("www.pornhub.com", DnsPacket.TYPE_A, 0x0E0E)).response!!, 0x0E0E, Rcode.NXDOMAIN)
    }

    // ------------------------------------------------------------- dans l'autre sens

    @Test
    fun ourReadersUnderstandMessagesBuiltByDnsjava() {
        val qname = Name.fromString("Www.Exemple.FR.")
        val dq = Message.newQuery(Record.newRecord(qname, Type.AAAA, DClass.IN))
        val wire = dq.toWire()
        val parsed = DnsPacket.parseQuestion(wire)!!
        assertEquals("www.exemple.fr", parsed.name)
        assertEquals(DnsPacket.TYPE_AAAA, parsed.qtype)

        // Réponse dnsjava (noms COMPRESSÉS par dnsjava) : CNAME puis deux adresses.
        val resp = Message(dq.header.getID())
        resp.header.setFlag(Flags.QR.toInt()); resp.header.setFlag(Flags.RD.toInt()); resp.header.setFlag(Flags.RA.toInt())
        resp.addRecord(Record.newRecord(qname, Type.AAAA, DClass.IN), Section.QUESTION)
        val target = Name.fromString("cdn.exemple.fr.")
        resp.addRecord(org.xbill.DNS.CNAMERecord(qname, DClass.IN, 600, target), Section.ANSWER)
        resp.addRecord(AAAARecord(target, DClass.IN, 120, InetAddress.getByAddress(ip6(1))), Section.ANSWER)
        resp.addRecord(AAAARecord(target, DClass.IN, 80, InetAddress.getByAddress(ip6(2))), Section.ANSWER)
        val rw = resp.toWire()
        assertTrue(DnsPacket.sameQuestion(wire, rw))
        val answers = DnsPacket.parseAnswers(rw)!!
        assertTrue(answers.complete)
        assertEquals(listOf("www.exemple.fr", "cdn.exemple.fr", "cdn.exemple.fr"), answers.records.map { it.name })
        val addrs = DnsPacket.extractAddresses(rw, DnsPacket.TYPE_AAAA)!!
        assertEquals(2, addrs.rdatas.size)
        assertArrayEquals(ip6(2), addrs.rdatas[1])
        assertEquals(80L, addrs.ttlSeconds)
    }
}
