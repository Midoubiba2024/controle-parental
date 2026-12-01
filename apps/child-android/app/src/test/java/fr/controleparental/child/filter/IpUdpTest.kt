package fr.controleparental.child.filter

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IpUdpTest {

    private val v4a = byteArrayOf(10, 111, 0, 2)
    private val v4b = byteArrayOf(10, 111, 0, 1)
    private val v6a = ByteArray(16).also { it[0] = 0xFD.toByte(); it[15] = 2 }
    private val v6b = ByteArray(16).also { it[0] = 0xFD.toByte(); it[15] = 1 }
    private val payload = "requete-dns".toByteArray()

    /** Somme de contrôle Internet sur une plage : vaut 0 si la somme stockée est juste. */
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

    @Test
    fun ipv4RoundTripWithValidChecksums() {
        val pkt = IpUdp.build(v4b, 53, v4a, 40000, payload)
        assertEquals(20 + 8 + payload.size, pkt.size)
        assertEquals("somme d'en-tête IPv4", 0, verify(pkt.copyOf(20)))
        assertEquals("somme UDP", 0, verify(v4b, v4a, pkt.copyOfRange(20, pkt.size), extra = 17L + 8 + payload.size))
        val dg = IpUdp.parse(pkt, pkt.size)!!
        assertFalse(dg.isIpv6)
        assertArrayEquals(v4b, dg.srcIp); assertArrayEquals(v4a, dg.dstIp)
        assertEquals(53, dg.srcPort); assertEquals(40000, dg.dstPort)
        assertArrayEquals(payload, dg.payload)
    }

    @Test
    fun ipv6RoundTripWithMandatoryUdpChecksum() {
        val pkt = IpUdp.build(v6b, 53, v6a, 40001, payload)
        assertEquals(40 + 8 + payload.size, pkt.size)
        assertEquals(6, (pkt[0].toInt() and 0xF0) ushr 4)
        assertTrue("la somme UDP n'est jamais nulle en IPv6", DnsPacket.u16(pkt, 46) != 0)
        assertEquals(0, verify(v6b, v6a, pkt.copyOfRange(40, pkt.size), extra = 17L + 8 + payload.size))
        val dg = IpUdp.parse(pkt, pkt.size)!!
        assertTrue(dg.isIpv6)
        assertArrayEquals(v6b, dg.srcIp); assertArrayEquals(v6a, dg.dstIp)
        assertEquals(40001, dg.dstPort)
        assertArrayEquals(payload, dg.payload)
    }

    @Test
    fun oddPayloadLengthsKeepValidChecksums() {
        val odd = byteArrayOf(1, 2, 3)
        val pkt = IpUdp.build(v4b, 53, v4a, 1, odd)
        assertEquals(0, verify(v4b, v4a, pkt.copyOfRange(20, pkt.size), extra = 17L + 8 + odd.size))
    }

    @Test
    fun trailingBytesInTheReadBufferAreIgnored() {
        val pkt = IpUdp.build(v4b, 53, v4a, 40000, payload)
        val buffer = pkt + ByteArray(40) { 0x55 }
        assertArrayEquals(payload, IpUdp.parse(buffer, buffer.size)!!.payload)
    }

    @Test
    fun whatIsNotPlainUdpIsNotServed() {
        val v4 = IpUdp.build(v4b, 53, v4a, 40000, payload)
        assertNull("TCP", IpUdp.parse(v4.copyOf().also { it[9] = 6 }, v4.size))
        assertNull("fragment", IpUdp.parse(v4.copyOf().also { it[6] = 0x20 }, v4.size))
        assertNull("paquet coupé", IpUdp.parse(v4, v4.size - 4))
        assertNull("longueur UDP incohérente", IpUdp.parse(v4.copyOf().also { it[25] = 2 }, v4.size))
        val v6 = IpUdp.build(v6b, 53, v6a, 40000, payload)
        assertNull("en-tête d'extension IPv6 / TCP", IpUdp.parse(v6.copyOf().also { it[6] = 6 }, v6.size))
        assertNull("IPv6 coupé", IpUdp.parse(v6, 47))
        assertNull("ni v4 ni v6", IpUdp.parse(byteArrayOf(0x50, 0, 0, 0), 4))
        assertNull("longueur annoncée au-delà du tampon", IpUdp.parse(v4, v4.size + 1))
    }
}
