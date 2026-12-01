package fr.controleparental.child.filter

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Refus immédiat (RST) des connexions TCP vers le résolveur virtuel : le système
 * tente le DNS sur TCP (53) et le DNS sur TLS opportuniste (853) ; sans réponse il
 * attend un délai avant de se replier sur l'UDP.
 */
class IpTcpTest {

    private val client4 = byteArrayOf(10, 111, 0, 2)
    private val resolver4 = byteArrayOf(10, 111, 0, 1)
    private val client6 = ByteArray(16).also { it[0] = 0xFD.toByte(); it[1] = 0x66; it[15] = 2 }
    private val resolver6 = ByteArray(16).also { it[0] = 0xFD.toByte(); it[1] = 0x66; it[15] = 1 }

    private val SYN = 0x02
    private val RST = 0x04
    private val ACK = 0x10

    /** Segment TCP construit à la main, avec [optionWords] mots de 32 bits d'options (comme un vrai SYN). */
    private fun segment(
        src: ByteArray, dst: ByteArray, srcPort: Int, dstPort: Int, seq: Long,
        flags: Int = SYN, optionWords: Int = 5, dataOffsetWords: Int = 5 + optionWords,
    ): ByteArray {
        val v6 = src.size == 16
        val ipLen = if (v6) 40 else 20
        val tcpLen = 20 + 4 * optionWords
        val p = ByteArray(ipLen + tcpLen)
        if (v6) {
            p[0] = 0x60
            DnsPacket.setU16(p, 4, tcpLen)
            p[6] = 6; p[7] = 64
            System.arraycopy(src, 0, p, 8, 16); System.arraycopy(dst, 0, p, 24, 16)
        } else {
            p[0] = 0x45
            DnsPacket.setU16(p, 2, p.size)
            DnsPacket.setU16(p, 6, 0x4000)
            p[8] = 64; p[9] = 6
            System.arraycopy(src, 0, p, 12, 4); System.arraycopy(dst, 0, p, 16, 4)
        }
        DnsPacket.setU16(p, ipLen, srcPort)
        DnsPacket.setU16(p, ipLen + 2, dstPort)
        for (k in 0 until 4) p[ipLen + 4 + k] = (seq ushr (24 - 8 * k)).toByte()
        p[ipLen + 12] = (dataOffsetWords shl 4).toByte()
        p[ipLen + 13] = flags.toByte()
        DnsPacket.setU16(p, ipLen + 14, 65535)
        if (optionWords > 0) { p[ipLen + 20] = 2; p[ipLen + 21] = 4; DnsPacket.setU16(p, ipLen + 22, 1400) }   // MSS
        return p
    }

    /** Somme de contrôle Internet : vaut 0 si la somme stockée est juste. */
    private fun verify(vararg parts: ByteArray, extra: Long = 0): Int {
        var s = extra
        for (b in parts) {
            var i = 0
            while (i < b.size - 1) { s += ((b[i].toInt() and 0xFF) shl 8 or (b[i + 1].toInt() and 0xFF)).toLong(); i += 2 }
            if (b.size % 2 == 1) s += ((b[b.size - 1].toInt() and 0xFF) shl 8).toLong()
        }
        while (s shr 16 != 0L) s = (s and 0xFFFF) + (s shr 16)
        return (s.inv() and 0xFFFF).toInt()
    }

    private fun u32(b: ByteArray, off: Int): Long = (DnsPacket.u16(b, off).toLong() shl 16) or DnsPacket.u16(b, off + 2).toLong()

    @Test
    fun ipv4SynIsReadAndRefusedWithAValidRst() {
        val pkt = segment(client4, resolver4, 40000, 53, seq = 0x12345678)
        val syn = IpTcp.parseSyn(pkt, pkt.size)!!
        assertArrayEquals(client4, syn.srcIp); assertArrayEquals(resolver4, syn.dstIp)
        assertEquals(40000, syn.srcPort); assertEquals(53, syn.dstPort)
        assertEquals(0x12345678L, syn.seq)

        val rst = IpTcp.buildRst(syn)
        assertEquals(40, rst.size)
        assertEquals(0x45, rst[0].toInt())
        assertEquals("longueur totale", 40, DnsPacket.u16(rst, 2))
        assertEquals("TCP", 6, rst[9].toInt())
        assertTrue("TTL", rst[8].toInt() > 0)
        assertEquals("somme d'en-tête IPv4", 0, verify(rst.copyOf(20)))
        assertArrayEquals("de la destination…", resolver4, rst.copyOfRange(12, 16))
        assertArrayEquals("… vers la source", client4, rst.copyOfRange(16, 20))
        val tcp = rst.copyOfRange(20, 40)
        assertEquals(53, DnsPacket.u16(tcp, 0)); assertEquals(40000, DnsPacket.u16(tcp, 2))
        assertEquals("seq", 0L, u32(tcp, 4))
        assertEquals("ack = seq + 1", 0x12345679L, u32(tcp, 8))
        assertEquals("en-tête de 20 octets", 0x50, tcp[12].toInt() and 0xF0)
        assertEquals("RST|ACK", RST or ACK, tcp[13].toInt() and 0xFF)
        assertEquals("fenêtre", 0, DnsPacket.u16(tcp, 14))
        assertEquals("urgent", 0, DnsPacket.u16(tcp, 18))
        assertEquals("somme TCP (pseudo-en-tête v4)", 0, verify(resolver4, client4, tcp, extra = 6L + 20))
    }

    @Test
    fun ipv6SynForDnsOverTlsIsRefusedWithAValidRst() {
        val pkt = segment(client6, resolver6, 51234, 853, seq = 7)
        val syn = IpTcp.parseSyn(pkt, pkt.size)!!
        assertEquals(853, syn.dstPort)
        assertArrayEquals(client6, syn.srcIp)
        val rst = IpTcp.buildRst(syn)
        assertEquals(60, rst.size)
        assertEquals(6, (rst[0].toInt() and 0xF0) ushr 4)
        assertEquals("longueur de charge utile", 20, DnsPacket.u16(rst, 4))
        assertEquals("en-tête suivant : TCP", 6, rst[6].toInt())
        assertTrue("limite de sauts", rst[7].toInt() > 0)
        assertArrayEquals(resolver6, rst.copyOfRange(8, 24))
        assertArrayEquals(client6, rst.copyOfRange(24, 40))
        val tcp = rst.copyOfRange(40, 60)
        assertEquals(853, DnsPacket.u16(tcp, 0)); assertEquals(51234, DnsPacket.u16(tcp, 2))
        assertEquals(8L, u32(tcp, 8))
        assertEquals(RST or ACK, tcp[13].toInt() and 0xFF)
        assertEquals("somme TCP (pseudo-en-tête v6)", 0, verify(resolver6, client6, tcp, extra = 6L + 20))
    }

    @Test
    fun acknowledgementWrapsAround() {
        val pkt = segment(client4, resolver4, 1, 53, seq = 0xFFFFFFFFL, optionWords = 0)
        val rst = IpTcp.buildRst(IpTcp.parseSyn(pkt, pkt.size)!!)
        assertEquals(0L, u32(rst, 28))
        assertEquals(0, verify(resolver4, client4, rst.copyOfRange(20, 40), extra = 6L + 20))
    }

    @Test
    fun trailingBytesInTheReadBufferAreIgnored() {
        val pkt = segment(client4, resolver4, 40000, 53, seq = 1)
        val buffer = pkt + ByteArray(30) { 0x55 }
        assertNotNull(IpTcp.parseSyn(buffer, buffer.size))
        assertEquals(40000, IpTcp.parseSyn(buffer, pkt.size)!!.srcPort)
    }

    @Test
    fun whatIsNotAConnectionAttemptIsIgnored() {
        val v4 = segment(client4, resolver4, 40000, 53, seq = 1)
        assertNull("SYN|ACK", IpTcp.parseSyn(segment(client4, resolver4, 40000, 53, 1, flags = SYN or ACK), v4.size))
        assertNull("ACK seul", IpTcp.parseSyn(segment(client4, resolver4, 40000, 53, 1, flags = ACK), v4.size))
        assertNull("RST", IpTcp.parseSyn(segment(client4, resolver4, 40000, 53, 1, flags = RST), v4.size))
        assertNull("SYN|RST : on ne répond jamais à un RST", IpTcp.parseSyn(segment(client4, resolver4, 40000, 53, 1, flags = SYN or RST), v4.size))
        val udp = IpUdp.build(client4, 40000, resolver4, 53, ByteArray(30))
        assertNull("UDP", IpTcp.parseSyn(udp, udp.size))
        assertNull("paquet coupé", IpTcp.parseSyn(v4, v4.size - 1))
        assertNull("longueur au-delà du tampon", IpTcp.parseSyn(v4, v4.size + 1))
        assertNull("longueur négative", IpTcp.parseSyn(v4, -1))
        assertNull("fragment", IpTcp.parseSyn(v4.copyOf().also { it[6] = 0x20 }, v4.size))
        assertNull("décalage de fragment", IpTcp.parseSyn(v4.copyOf().also { DnsPacket.setU16(it, 6, 0x0001) }, v4.size))
        assertNull("en-tête IPv4 trop court", IpTcp.parseSyn(v4.copyOf().also { it[0] = 0x44 }, v4.size))
        assertNull("décalage TCP < 5 mots", IpTcp.parseSyn(segment(client4, resolver4, 40000, 53, 1, dataOffsetWords = 4), v4.size))
        assertNull("en-tête TCP au-delà du paquet", IpTcp.parseSyn(segment(client4, resolver4, 40000, 53, 1, dataOffsetWords = 15), v4.size))
        val v6 = segment(client6, resolver6, 40000, 53, seq = 1)
        assertNotNull(IpTcp.parseSyn(v6, v6.size))
        assertNull("en-tête d'extension IPv6", IpTcp.parseSyn(v6.copyOf().also { it[6] = 0 }, v6.size))
        assertNull("IPv6 coupé", IpTcp.parseSyn(v6, 59))
        assertNull("ni v4 ni v6", IpTcp.parseSyn(byteArrayOf(0x50) + ByteArray(59), 60))
        assertNull("vide", IpTcp.parseSyn(ByteArray(0), 0))
        val rst = IpTcp.buildRst(IpTcp.parseSyn(v4, v4.size)!!)
        assertNull("notre propre RST n'est pas une tentative de connexion", IpTcp.parseSyn(rst, rst.size))
    }
}
