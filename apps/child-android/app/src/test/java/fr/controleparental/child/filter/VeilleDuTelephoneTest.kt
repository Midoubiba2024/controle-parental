package fr.controleparental.child.filter

import fr.controleparental.child.filter.TunnelHealthPolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

/**
 * Défaut réel du 02/01/2027 : la nuit, le filtre de deux téléphones se suspendait plusieurs
 * fois par heure, une à six minutes, sans aucune panne. La veille profonde du téléphone
 * était comptée comme un fil de lecture figé.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class VeilleDuTelephoneTest {

    private fun decide(l: LocalDnsVpnService.Liveness, rebuilds: Int = 0) = TunnelHealthPolicy.decide(
        TunnelHealthPolicy.Facts(
            nowMs = AwakeClock.now(), loopAlive = l.alive, loopSilentMs = l.silentMs(),
            monitorRestMs = TunnelHealthPolicy.CHECK_EVERY_MS, upstreamOkMs = AwakeClock.now(),
            upstreamFailures = 0, underlyingValidated = true, lockdown = false,
            upstreamRebuildAtMs = null, recentLoopRebuilds = rebuilds,
        ),
    )

    @Test
    fun aSleepingPhoneNeverSuspendsTheFilter() {
        val l = LocalDnsVpnService.Liveness()
        repeat(20) {
            l.beat()
            ShadowSystemClock.simulateDeepSleep(Duration.ofMinutes(7))
            assertEquals("réveil n°${it + 1}", Action.OK, decide(l, rebuilds = TunnelHealthPolicy.MAX_LOOP_REBUILDS))
        }
    }

    @Test
    fun aLoopFrozenWhileThePhoneIsAwakeIsStillSeen() {
        val l = LocalDnsVpnService.Liveness()
        l.beat()
        ShadowSystemClock.advanceBy(Duration.ofMillis(TunnelHealthPolicy.LOOP_STALE_MS))
        assertEquals(Action.REBUILD_LOOP, decide(l))
        assertEquals(Action.SUSPEND, decide(l, rebuilds = TunnelHealthPolicy.MAX_LOOP_REBUILDS))
    }

    @Test
    fun failuresAtWakeUpAreNotALongOutage() {
        val health = UpstreamHealth(AwakeClock::now)
        health.onAnswer()
        val before = AwakeClock.now()
        ShadowSystemClock.simulateDeepSleep(Duration.ofHours(2))
        assertEquals("la veille ne compte pas", before, AwakeClock.now())
        repeat(TunnelHealthPolicy.MIN_FAILURES) { health.onFailure() }
        assertTrue(AwakeClock.now() - health.lastOkAt < TunnelHealthPolicy.UPSTREAM_DOWN_MS)
    }
}
