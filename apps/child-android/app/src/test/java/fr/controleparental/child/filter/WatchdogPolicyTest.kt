package fr.controleparental.child.filter

import fr.controleparental.child.filter.WatchdogPolicy.Reactivation
import fr.controleparental.child.filter.WatchdogPolicy.Resume
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchdogPolicyTest {

    private val strict = BypassDetector.Bypass("private_dns", "dns.google")

    private fun resume(
        suspended: Boolean = true, desired: Boolean = true, bypass: BypassDetector.Bypass? = null,
        otherVpn: Boolean = false, attempts: Int = 0,
    ) = WatchdogPolicy.resume(suspended, desired, bypass, otherVpn, attempts)

    // ------------------------------------------------------------- U1 : jamais détrôner un autre VPN

    @Test
    fun neverResumesSilentlyWhileAnotherVpnIsActive() {
        // AVANT : la veille appelait VpnService.prepare() (via hasConsent/start) alors
        // qu'un autre VPN tournait : avec un consentement déjà donné, Android remplace
        // l'autre VPN sans aucun geste de l'enfant.
        assertFalse(WatchdogPolicy.canResumeSilently(true, true, null, otherVpn = true, attempts = 0))
        assertEquals(Resume.ASK_CHILD_OTHER_VPN, resume(otherVpn = true))
        assertEquals("même si le DNS privé est encore réglé", Resume.ASK_CHILD_OTHER_VPN, resume(otherVpn = true, bypass = strict))
        assertTrue(WatchdogPolicy.canResumeSilently(true, true, null, otherVpn = false, attempts = 0))
    }

    @Test
    fun resumeRules() {
        assertEquals(Resume.NONE, resume(suspended = false))
        assertEquals("filtrage plus voulu : on oublie la suspension", Resume.CLEAR, resume(desired = false))
        assertEquals("DNS privé toujours strict : on reste suspendu", Resume.NONE, resume(bypass = strict))
        assertEquals(Resume.TRY_SILENT, resume(attempts = 0))
        assertEquals(Resume.TRY_SILENT, resume(attempts = 1))
        assertEquals("deux essais sans succès : on demande à l'enfant", Resume.ASK_CHILD, resume(attempts = 2))
    }

    // ------------------------------------------------------------- U2 : compteur remis à zéro

    @Test
    fun eachPrivateDnsEpisodeGetsItsOwnSilentAttempts() {
        // AVANT : le compteur n'était jamais remis à zéro ; dès le 3e épisode « DNS
        // privé », l'enfant recevait « Réactiver » au lieu d'une reprise automatique.
        val attempts = ResumeAttempts()
        repeat(5) { episode ->
            assertEquals("épisode ${episode + 1}", Resume.TRY_SILENT, resume(attempts = attempts.count))
            attempts.recordAttempt()
            // Le tunnel est reparti : nouvel épisode, nouveaux essais.
            attempts.onTunnelRunning()
        }
        attempts.recordAttempt(); attempts.recordAttempt()
        assertEquals(Resume.ASK_CHILD, resume(attempts = attempts.count))
    }

    @Test fun repriseSeulementSiToutesLesConditionsSontReunies() {
        fun decision(
            enrolled: Boolean = true, visible: Boolean = true, desired: Boolean = true,
            active: Boolean = false, revoked: Boolean = false, paused: Boolean = false,
            dns: BypassDetector.Bypass? = null, otherVpn: Boolean = false, attempts: Int = 0,
        ) = WatchdogPolicy.restart(enrolled, visible, desired, active, revoked, paused, dns, otherVpn, attempts)

        assertEquals(Resume.TRY_SILENT, decision())
        assertEquals(Resume.NONE, decision(enrolled = false))
        assertEquals(Resume.NONE, decision(visible = false))
        assertEquals(Resume.CLEAR, decision(desired = false))
        assertEquals(Resume.NONE, decision(active = true))
        assertEquals(Resume.NONE, decision(revoked = true))
        assertEquals(Resume.NONE, decision(paused = true))
        assertEquals(Resume.NONE, decision(dns = strict))
        assertEquals(Resume.ASK_CHILD_OTHER_VPN, decision(otherVpn = true))
        assertEquals(Resume.TRY_SILENT, decision(attempts = 1))
        assertEquals(Resume.ASK_CHILD, decision(attempts = 2))
    }

    @Test fun unAutreVpnOuUneRevocationInterditMemeDePreparerLeVpn() {
        assertEquals(Resume.NONE, WatchdogPolicy.consent(true, false) { error("révoqué") })
        assertEquals(Resume.NONE, WatchdogPolicy.consent(false, true) { error("autre VPN") })
        assertEquals(Resume.ASK_CHILD, WatchdogPolicy.consent(false, false) { false })
        assertEquals(Resume.TRY_SILENT, WatchdogPolicy.consent(false, false) { true })
    }

    @Test fun deuxEssaisEspacesPartagesAvecLeSystemePuisUnGeste() {
        val attempts = ResumeAttempts()
        assertTrue(attempts.reserve("A", 0))
        assertFalse("START_STICKY en même temps", attempts.reserve("A", 0))
        assertFalse(attempts.reserve("A", 29_999))
        assertTrue(attempts.reserve("A", 30_000))
        assertFalse(attempts.reserve("A", 60_000))
        assertEquals(2, attempts.countFor("A"))
        assertEquals(0, attempts.countFor("B"))
        assertTrue(attempts.reserve("B", 60_000))
        attempts.onTunnelRunning()
        assertTrue(attempts.reserve("B", 60_001))
    }

    // ------------------------------------------------------------- U4(3) : demande de réactivation

    private fun reactivation(
        requestedAt: String? = "2026-12-01T10:00:00+00:00", lastHandled: String? = null, ackPending: String? = null,
        running: Boolean = false, paused: Boolean = false, canAlert: Boolean = true,
    ) = WatchdogPolicy.reactivation(requestedAt, lastHandled, ackPending, running, paused, canAlert)

    @Test
    fun reactivationIsShownOnlyWhenItCanBeSeen() {
        assertEquals(Reactivation.SHOW, reactivation())
        assertEquals(Reactivation.NONE, reactivation(requestedAt = null))
        assertEquals("déjà montrée", Reactivation.NONE, reactivation(lastHandled = "2026-12-01T10:00:00+00:00"))
        assertEquals("accusé perdu : on le renvoie seul", Reactivation.RETRY_ACK,
            reactivation(ackPending = "2026-12-01T10:00:00+00:00", lastHandled = "2026-12-01T10:00:00+00:00"))
        assertEquals("tunnel reparti", Reactivation.NONE, reactivation(running = true))
        assertEquals("filtrage en pause", Reactivation.NONE, reactivation(paused = true))
        assertEquals("notifications coupées : rien ne peut s'afficher, pas d'accusé", Reactivation.CANNOT_ALERT, reactivation(canAlert = false))
    }

    // ------------------------------------------------------------- U9 : plafond des demandes d'accès

    @Test
    fun pendingRequestCapMirrorsTheServer() {
        assertEquals(20, BrowseRequestPolicy.MAX_PENDING)
        assertFalse(BrowseRequestPolicy.capReached(mapOf("a.fr" to "pending", "b.fr" to "approved")))
        assertTrue(BrowseRequestPolicy.capReached((1..20).associate { "s$it.fr" to "pending" }))
        assertFalse(BrowseRequestPolicy.capReached((1..20).associate { "s$it.fr" to "denied" }))
    }

    @Test
    fun serverRefusalsAreToldApartFromNetworkFailures() {
        // AVANT : tout refus du serveur s'affichait comme une panne réseau (« réessaie »).
        assertEquals(BrowseRequestPolicy.Result.FORBIDDEN, BrowseRequestPolicy.resultOf("http_403"))
        assertEquals(BrowseRequestPolicy.Result.TOO_MANY, BrowseRequestPolicy.resultOf("http_429"))
        assertEquals(BrowseRequestPolicy.Result.REJECTED, BrowseRequestPolicy.resultOf("http_400"))
        assertEquals(BrowseRequestPolicy.Result.NETWORK, BrowseRequestPolicy.resultOf("http_500"))
        assertEquals(BrowseRequestPolicy.Result.NETWORK, BrowseRequestPolicy.resultOf("network"))
    }

    // ------------------------------------------------------------- LOT 23 : veille de la veille

    @Test
    fun aSilentTunnelMonitorIsRestartedAtMostOncePerMinute() {
        val stale = WatchdogPolicy.MONITOR_STALE_MS
        assertFalse(WatchdogPolicy.shouldHealMonitor(now = 100_000, lastTick = 100_000 - stale + 1, lastHeal = 0))
        assertTrue(WatchdogPolicy.shouldHealMonitor(now = 100_000, lastTick = 100_000 - stale, lastHeal = 0))
        assertFalse("relancée il y a 30 s", WatchdogPolicy.shouldHealMonitor(now = 200_000, lastTick = 0, lastHeal = 170_000))
        assertTrue(WatchdogPolicy.shouldHealMonitor(now = 200_000, lastTick = 0, lastHeal = 200_000 - WatchdogPolicy.HEAL_EVERY_MS))
    }

    @Test
    fun anUpstreamSuspensionIsReportedAsSuchToTheParent() {
        val s = FilterState.of(running = false, paused = false, bypass = null, suspendedForPrivateDns = false, otherVpn = false, desired = true, suspendedForUpstream = true)
        assertEquals(FilterState.SUSPENDED_UPSTREAM, s)
        assertFalse("vpn_active = false : le parent est alerté (protection coupée)", s.tunnelUp)
        assertEquals("upstream_unreachable", s.serverBypassReason)
        // Contrainte de la colonne (migration 0037) : ^[a-z][a-z0-9_]{0,39}$ — aucune migration nécessaire.
        assertTrue(Regex("^[a-z][a-z0-9_]{0,39}$").matches(s.serverBypassReason!!))
        assertEquals("tunnel en service : l'état réel prime", FilterState.ACTIVE,
            FilterState.of(running = true, paused = false, bypass = null, suspendedForPrivateDns = false, otherVpn = false, desired = true, suspendedForUpstream = true))
        assertEquals("filtrage jamais voulu", FilterState.OFF,
            FilterState.of(running = false, paused = false, bypass = null, suspendedForPrivateDns = false, otherVpn = false, desired = false, suspendedForUpstream = true))
    }
}
