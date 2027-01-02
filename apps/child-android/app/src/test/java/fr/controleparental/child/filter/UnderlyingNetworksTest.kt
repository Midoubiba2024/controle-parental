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
    fun aSecondaryNetworkComingAndGoingDoesNotRestartTheOutageMeasure() {
        val n = UnderlyingNetworks()
        n.onCapabilities(wifi, validated = true)
        n.onLinkProperties(wifi, listOf(boxDns))
        val up = n.onCapabilities(mobile, validated = false)
        assertTrue("dernier bon serveur oublié", up.reset)
        assertFalse(up.restartsOutage)
        assertFalse("même DNS", n.onLinkProperties(mobile, listOf(boxDns)).restartsOutage)
        assertFalse(n.onLost(mobile).restartsOutage)
        n.onCapabilities(mobile, validated = true)
        assertFalse("DNS ajouté", n.onLinkProperties(mobile, listOf(mobileDns)).restartsOutage)
        assertTrue("DNS disparu", n.onLost(wifi).restartsOutage)
    }

    @Test
    fun aNetworkComingBackAfterACutRestartsTheOutageMeasure() {
        val n = UnderlyingNetworks()
        n.onCapabilities(wifi, validated = true)
        n.onLinkProperties(wifi, listOf(boxDns))
        assertTrue(n.onLost(wifi).restartsOutage)
        assertTrue(n.onCapabilities(mobile, validated = false).restartsOutage)
        assertTrue("pas encore validé", n.onLinkProperties(mobile, listOf(mobileDns)).restartsOutage)
        assertFalse("validation seule", n.onCapabilities(mobile, validated = true).restartsOutage)
    }

    /** Panne vue sur le téléphone virtuel : les données mobiles vont et viennent, le Wi-Fi reste. */
    @Test
    fun aMuteUpstreamIsSuspendedInTimeEvenIfTheSecondaryNetworkFlaps() {
        var now = 0L
        val n = UnderlyingNetworks()
        val health = UpstreamHealth { now }
        var rebuiltAt: Long? = null
        n.onCapabilities(wifi, validated = true)
        n.onLinkProperties(wifi, listOf(boxDns))
        health.onAnswer()
        while (now < 120_000) {
            now += 5_000
            health.onFailure()
            if (now % 40_000 == 0L) {
                val c = if (now % 80_000 == 0L) n.onLost(mobile) else n.onCapabilities(mobile, validated = true)
                if (c.restartsOutage) health.restart()
            }
            if (now % TunnelHealthPolicy.CHECK_EVERY_MS != 0L) continue
            rebuiltAt?.let { if (health.lastOkAt > it) rebuiltAt = null }
            val action = TunnelHealthPolicy.decide(TunnelHealthPolicy.Facts(
                nowMs = now, loopAlive = true, loopSilentMs = 0, monitorRestMs = TunnelHealthPolicy.CHECK_EVERY_MS, upstreamOkMs = health.lastOkAt,
                upstreamFailures = health.failuresSinceOk, underlyingValidated = n.anyValidated,
                lockdown = false, upstreamRebuildAtMs = rebuiltAt, recentLoopRebuilds = 0,
            ))
            if (action == TunnelHealthPolicy.Action.REBUILD_UPSTREAM) rebuiltAt = now
            if (action == TunnelHealthPolicy.Action.SUSPEND) break
        }
        assertEquals("suspendu après 30 s de panne puis 20 s de grâce", 60_000L, now)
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
