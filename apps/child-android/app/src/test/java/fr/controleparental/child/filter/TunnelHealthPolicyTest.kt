package fr.controleparental.child.filter

import fr.controleparental.child.filter.TunnelHealthPolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 23 — Vivacité du tunnel. Incident réel (10/12/2026) : tunnel établi, plus aucune
 * résolution DNS pour tout le téléphone jusqu'au redémarrage, et rien ne s'en apercevait.
 */
class TunnelHealthPolicyTest {

    private val now = 10_000_000L

    private fun facts(
        loopAlive: Boolean = true,
        beatAgo: Long = 500,
        okAgo: Long = 1_000,
        failures: Int = 0,
        validated: Boolean = true,
        lockdown: Boolean = false,
        rebuiltAgo: Long? = null,
        loopRebuilds: Int = 0,
        monitorRest: Long = TunnelHealthPolicy.CHECK_EVERY_MS,
    ) = TunnelHealthPolicy.Facts(
        nowMs = now, loopAlive = loopAlive, loopSilentMs = beatAgo, monitorRestMs = monitorRest, upstreamOkMs = now - okAgo,
        upstreamFailures = failures, underlyingValidated = validated, lockdown = lockdown,
        upstreamRebuildAtMs = rebuiltAgo?.let { now - it }, recentLoopRebuilds = loopRebuilds,
    )

    @Test
    fun aHealthyTunnelIsLeftAloneAndSendsNothing() {
        assertEquals(Action.OK, TunnelHealthPolicy.decide(facts()))
        assertEquals("aucun trafic depuis longtemps n'est pas une panne", Action.OK, TunnelHealthPolicy.decide(facts(okAgo = 3_600_000)))
    }

    // ------------------------------------------------------------- boucle de lecture

    @Test
    fun aDeadReadLoopRebuildsTheTunnel() {
        // AVANT : une exception de lecture terminait la boucle à jamais, tunnel établi.
        assertEquals(Action.REBUILD_LOOP, TunnelHealthPolicy.decide(facts(loopAlive = false)))
    }

    @Test
    fun aFrozenReadLoopRebuildsTheTunnel() {
        assertEquals(Action.OK, TunnelHealthPolicy.decide(facts(beatAgo = TunnelHealthPolicy.LOOP_STALE_MS - 1)))
        assertEquals(Action.REBUILD_LOOP, TunnelHealthPolicy.decide(facts(beatAgo = TunnelHealthPolicy.LOOP_STALE_MS)))
    }

    @Test
    fun aFrozenAppIsNotAFrozenLoop() {
        // Android a gelé toute l'application : veille ET fil de lecture. Au dégel, le silence
        // du fil ne prouve rien, même après trois dégels rapprochés.
        val late = TunnelHealthPolicy.CHECK_EVERY_MS + TunnelHealthPolicy.MONITOR_LATE_MS
        for (rebuilds in 0..TunnelHealthPolicy.MAX_LOOP_REBUILDS) {
            assertEquals(Action.OK, TunnelHealthPolicy.decide(facts(beatAgo = 600_000, monitorRest = late, loopRebuilds = rebuilds)))
        }
        assertEquals("à l'heure, un fil muet est bien une panne", Action.REBUILD_LOOP,
            TunnelHealthPolicy.decide(facts(beatAgo = 600_000, monitorRest = late - 1)))
        assertEquals("un fil SORTI reste une panne, même au dégel", Action.REBUILD_LOOP,
            TunnelHealthPolicy.decide(facts(loopAlive = false, monitorRest = 600_000)))
    }

    @Test
    fun aFrozenLoopGetsANewReaderOnTheSameTunnelButADeadLoopGetsANewTunnel() {
        // LOT 23b (S28.5, Android 15) : rétablir tout le VPN pour une boucle seulement figée
        // faisait basculer l'interface, et une résolution échouait pendant la bascule.
        assertEquals(TunnelHealthPolicy.LoopRepair.RESTART_READER, TunnelHealthPolicy.loopRepair(loopAlive = true))
        assertEquals("descripteur suspect après une série d'erreurs", TunnelHealthPolicy.LoopRepair.REESTABLISH, TunnelHealthPolicy.loopRepair(loopAlive = false))
    }

    @Test
    fun aLoopThatKeepsDyingEndsInAVisibleSuspensionNotARebuildStorm() {
        assertEquals(Action.REBUILD_LOOP, TunnelHealthPolicy.decide(facts(loopAlive = false, loopRebuilds = TunnelHealthPolicy.MAX_LOOP_REBUILDS - 1)))
        assertEquals(Action.SUSPEND, TunnelHealthPolicy.decide(facts(loopAlive = false, loopRebuilds = TunnelHealthPolicy.MAX_LOOP_REBUILDS)))
        assertEquals("verrouillage : suspendre couperait tout", Action.REBUILD_LOOP,
            TunnelHealthPolicy.decide(facts(loopAlive = false, loopRebuilds = 9, lockdown = true)))
    }

    // ------------------------------------------------------------- amont

    @Test
    fun aFewRecentFailuresTriggerAProbeNotARebuild() {
        assertEquals(Action.PROBE, TunnelHealthPolicy.decide(facts(failures = 1, okAgo = 5_000)))
        assertEquals(Action.PROBE, TunnelHealthPolicy.decide(facts(failures = 5, okAgo = TunnelHealthPolicy.UPSTREAM_DOWN_MS - 1)))
        assertEquals(Action.PROBE, TunnelHealthPolicy.decide(facts(failures = TunnelHealthPolicy.MIN_FAILURES - 1, okAgo = 600_000)))
    }

    @Test
    fun aSilentUpstreamWithWorkingInternetRebuildsOnceThenSuspendsVisibly() {
        val down = TunnelHealthPolicy.UPSTREAM_DOWN_MS
        assertEquals(Action.REBUILD_UPSTREAM, TunnelHealthPolicy.decide(facts(failures = 3, okAgo = down)))
        assertEquals("délai de grâce après la reconstruction", Action.PROBE,
            TunnelHealthPolicy.decide(facts(failures = 3, okAgo = down + 10_000, rebuiltAgo = TunnelHealthPolicy.REBUILD_GRACE_MS - 1)))
        assertEquals(Action.SUSPEND, TunnelHealthPolicy.decide(facts(failures = 6, okAgo = down + 30_000, rebuiltAgo = TunnelHealthPolicy.REBUILD_GRACE_MS)))
    }

    @Test
    fun offlineIsNotTheFiltersFaultNothingIsSuspended() {
        assertEquals(Action.OK, TunnelHealthPolicy.decide(facts(failures = 50, okAgo = 600_000, validated = false)))
        assertEquals(Action.OK, TunnelHealthPolicy.decide(facts(failures = 50, okAgo = 600_000, validated = false, rebuiltAgo = 600_000)))
        assertEquals("ni sonde inutile hors ligne", Action.OK, TunnelHealthPolicy.decide(facts(failures = 1, validated = false)))
    }

    @Test
    fun withLockdownTheTunnelIsRebuiltPeriodicallyButNeverSuspended() {
        val f = { rebuiltAgo: Long -> facts(failures = 9, okAgo = 600_000, lockdown = true, rebuiltAgo = rebuiltAgo) }
        assertEquals(Action.PROBE, TunnelHealthPolicy.decide(f(TunnelHealthPolicy.LOCKDOWN_REBUILD_EVERY_MS - 1)))
        assertEquals(Action.REBUILD_UPSTREAM, TunnelHealthPolicy.decide(f(TunnelHealthPolicy.LOCKDOWN_REBUILD_EVERY_MS)))
    }

    @Test
    fun aDeadLoopIsHandledBeforeTheUpstream() {
        assertEquals(Action.REBUILD_LOOP, TunnelHealthPolicy.decide(facts(loopAlive = false, failures = 9, okAgo = 600_000)))
    }

    @Test
    fun theWholeSequenceFromSilenceToSuspensionStaysWellUnderTwoMinutes() {
        // Cadence de 15 s : premier échec à t=0, sondes, reconstruction, grâce, suspension.
        val worst = TunnelHealthPolicy.UPSTREAM_DOWN_MS + TunnelHealthPolicy.CHECK_EVERY_MS +
            maxOf(TunnelHealthPolicy.REBUILD_GRACE_MS, TunnelHealthPolicy.UPSTREAM_DOWN_MS) + TunnelHealthPolicy.CHECK_EVERY_MS
        assertTrue("$worst ms", worst <= 120_000)
    }

    // ------------------------------------------------------------- erreurs de lecture

    @Test
    fun aReadErrorIsRetriedWithAGrowingPauseAndOnlyAnUnbrokenSeriesStopsTheLoop() {
        // AVANT : `runCatching { read }.getOrNull() ?: break` — une seule erreur suffisait.
        assertEquals(ReadLoopPolicy.Next.RETRY, ReadLoopPolicy.onError(1))
        assertEquals(ReadLoopPolicy.Next.RETRY, ReadLoopPolicy.onError(ReadLoopPolicy.MAX_CONSECUTIVE - 1))
        assertEquals(ReadLoopPolicy.Next.GIVE_UP, ReadLoopPolicy.onError(ReadLoopPolicy.MAX_CONSECUTIVE))
        assertEquals(10L, ReadLoopPolicy.backoffMs(1))
        assertEquals(20L, ReadLoopPolicy.backoffMs(2))
        assertEquals("jamais de boucle à vide ni de pause interminable", 500L, ReadLoopPolicy.backoffMs(50))
        assertTrue((1..ReadLoopPolicy.MAX_CONSECUTIVE).all { ReadLoopPolicy.backoffMs(it) in 10L..500L })
    }

    @Test
    fun aSuspendedFilterRetriesEveryThirtySecondsThenEveryTwoMinutes() {
        assertEquals(30_000L, SuspensionRetry.delayMs(0))
        assertEquals(30_000L, SuspensionRetry.delayMs(SuspensionRetry.FAST_ATTEMPTS - 1))
        assertEquals(120_000L, SuspensionRetry.delayMs(SuspensionRetry.FAST_ATTEMPTS))
    }
}
