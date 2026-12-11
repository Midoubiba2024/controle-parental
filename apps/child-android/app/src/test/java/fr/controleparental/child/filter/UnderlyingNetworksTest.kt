package fr.controleparental.child.filter

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

/** LOT 23 — Réseaux d'origine suivis en direct (NetworkCallback), logique pure. */
class UnderlyingNetworksTest {

    private fun ip(a: Int, b: Int, c: Int, d: Int) = InetAddress.getByAddress(byteArrayOf(a.toByte(), b.toByte(), c.toByte(), d.toByte()))
    private val boxDns = ip(192, 168, 1, 1)
    private val mobileDns = ip(10, 20, 30, 40)
    private val wifi = 100L
    private val mobile = 200L

    @Test
    fun switchingFromWifiToMobileDataResetsTheLastGoodServerAndTheDnsList() {
        val n = UnderlyingNetworks()
        n.onCapabilities(wifi, validated = true)
        n.onLinkProperties(wifi, listOf(boxDns))
        assertEquals(listOf(boxDns), n.dnsServers)
        assertTrue(n.anyValidated)

        val up = n.onCapabilities(mobile, validated = false)
        assertTrue("nouveau réseau", up.reset)
        assertTrue(n.onLinkProperties(mobile, listOf(mobileDns)).dnsChanged)
        val lost = n.onLost(wifi)
        assertTrue(lost.networksChanged)
        assertTrue(lost.reset)
        assertEquals(listOf(mobileDns), n.dnsServers)
        assertFalse("données mobiles pas encore validées", n.anyValidated)
        n.onCapabilities(mobile, validated = true)
        assertTrue(n.anyValidated)
    }

    @Test
    fun aValidationChangeAloneDoesNotForgetAnything() {
        val n = UnderlyingNetworks()
        n.onCapabilities(wifi, validated = false)
        n.onLinkProperties(wifi, listOf(boxDns))
        assertFalse(n.onCapabilities(wifi, validated = true).reset)
        assertFalse("mêmes DNS", n.onLinkProperties(wifi, listOf(boxDns, boxDns)).reset)
    }

    @Test
    fun losingAnUnknownNetworkChangesNothing() {
        val n = UnderlyingNetworks()
        assertFalse(n.onLost(42L).reset)
        assertTrue(n.isEmpty)
        assertFalse(n.anyValidated)
    }

    @Test
    fun dnsServersAreDeduplicatedAcrossNetworks() {
        val n = UnderlyingNetworks()
        n.onLinkProperties(wifi, listOf(boxDns, mobileDns))
        n.onLinkProperties(mobile, listOf(mobileDns))
        assertEquals(listOf(boxDns, mobileDns), n.dnsServers)
        n.clear()
        assertTrue(n.isEmpty)
    }
}
