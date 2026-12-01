package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsFilterEngine.BlockReason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FilterLogicTest {

    // ------------------------------------------------------------- DNS privé

    private fun facts(name: String? = null, vpnActive: Boolean = false, mode: String? = null, host: String? = null) =
        BypassDetector.Facts(name, vpnActive, mode, host)

    @Test
    fun strictPrivateDnsIsABypass() {
        val b = BypassDetector.evaluate(facts(name = "DNS.Google."))!!
        assertEquals(BypassDetector.REASON_PRIVATE_DNS, b.reason)
        assertEquals("dns.google", b.host)
        assertEquals("dns.adguard.com", BypassDetector.evaluate(facts(mode = "hostname", host = "dns.adguard.com"))!!.host)
        assertEquals(BypassDetector.Bypass("private_dns", null), BypassDetector.evaluate(facts(mode = "hostname")))
        assertEquals(BypassDetector.Bypass("private_dns", null), BypassDetector.evaluate(facts(vpnActive = true)))
    }

    @Test
    fun automaticOrOffPrivateDnsIsNotABypass() {
        assertNull(BypassDetector.evaluate(facts()))
        assertNull(BypassDetector.evaluate(facts(mode = "off")))
        assertNull(BypassDetector.evaluate(facts(mode = "opportunistic")))
        assertNull("un nom resté dans les réglages alors que le mode est « automatique »",
            BypassDetector.evaluate(facts(mode = "opportunistic", host = "dns.google")))
        assertNull(BypassDetector.evaluate(facts(name = "  ")))
    }

    @Test
    fun filterStateCombinesTunnelAndBypass() {
        val bypass = BypassDetector.Bypass("private_dns", "dns.google")
        assertEquals(FilterState.ACTIVE, FilterState.of(running = true, bypass = null))
        assertEquals(FilterState.BYPASSED, FilterState.of(running = true, bypass = bypass))
        assertEquals("tunnel coupé : « coupé » prime", FilterState.OFF, FilterState.of(running = false, bypass = bypass))
    }

    // ------------------------------------------------------------- journal minimisé

    @Test
    fun sameSiteAndActionIsLoggedOncePerWindow() {
        val t = EventThrottle(windowMs = 600_000)
        assertTrue(t.shouldLog("www.google.com", "rewritten", 0))
        assertFalse(t.shouldLog("www.google.com", "rewritten", 599_999))
        assertTrue("autre action", t.shouldLog("www.google.com", "blocked", 1))
        assertTrue("autre site", t.shouldLog("exemple.fr", "rewritten", 1))
        assertTrue("fenêtre suivante", t.shouldLog("www.google.com", "rewritten", 600_000))
        assertTrue("horloge reculée : on ne se tait pas indéfiniment", t.shouldLog("www.google.com", "rewritten", -5))
    }

    @Test
    fun throttleStaysBounded() {
        val t = EventThrottle(windowMs = 1_000, maxEntries = 10)
        for (i in 0 until 100) assertTrue(t.shouldLog("site$i.fr", "blocked", 0))
        assertTrue(t.shouldLog("encore.fr", "blocked", 5_000))
    }

    // ------------------------------------------------------------- notification « site bloqué »

    @Test
    fun noBlockedSiteNotificationWhenTheParentDisabledRequests() {
        val p = BlockNotifyPolicy()
        assertFalse(p.shouldNotify("exemple.fr", BlockReason.BLACKLIST, null, askToBrowse = false, nowMs = 0))
        assertTrue(p.shouldNotify("exemple.fr", BlockReason.BLACKLIST, null, askToBrowse = true, nowMs = 0))
    }

    @Test
    fun blockedSiteNotificationIsRateLimited() {
        val p = BlockNotifyPolicy(globalMs = 600_000, perSiteMs = 3_600_000)
        assertTrue(p.shouldNotify("a.fr", BlockReason.CATEGORY, "adult", true, 0))
        assertFalse("même site", p.shouldNotify("a.fr", BlockReason.CATEGORY, "adult", true, 1_000))
        assertFalse("autre site, mais trop tôt", p.shouldNotify("b.fr", BlockReason.WHITELIST_ONLY, null, true, 300_000))
        assertTrue("autre site, dix minutes après", p.shouldNotify("b.fr", BlockReason.WHITELIST_ONLY, null, true, 600_000))
        assertFalse("a.fr : encore dans son heure", p.shouldNotify("a.fr", BlockReason.CATEGORY, "adult", true, 1_300_000))
        assertTrue(p.shouldNotify("a.fr", BlockReason.CATEGORY, "adult", true, 3_600_000))
    }

    @Test
    fun technicalBlocksAreNeverNotified() {
        val p = BlockNotifyPolicy()
        assertFalse(p.shouldNotify("doubleclick.net", BlockReason.CATEGORY, "ads_trackers", true, 0))
        assertFalse(p.shouldNotify("mechant.example", BlockReason.CATEGORY, "malware", true, 0))
        assertFalse(p.shouldNotify("dns.google", BlockReason.BYPASS, null, true, 0))
        assertTrue("un refus technique ne consomme pas le quota", p.shouldNotify("a.fr", BlockReason.BLACKLIST, null, true, 1))
    }

    // ------------------------------------------------------------- derniers sites bloqués

    @Test
    fun recentBlocksAreGroupedBySiteMostRecentFirstAndBounded() {
        val r = RecentBlocks(max = 3)
        assertTrue(r.record("www.a.fr", BlockReason.BLACKLIST, null, 1))
        r.record("cdn.b.com", BlockReason.CATEGORY, "social", 2)
        r.record("img.a.fr", BlockReason.BLACKLIST, null, 3)          // même site que le premier
        assertEquals(listOf("a.fr", "b.com"), r.list().map { it.site })
        r.record("c.org", BlockReason.WHITELIST_ONLY, null, 4)
        r.record("d.org", BlockReason.WHITELIST_ONLY, null, 5)
        assertEquals("borné à 3, le plus ancien sort", listOf("d.org", "c.org", "a.fr"), r.list().map { it.site })
        assertFalse(r.record("doubleclick.net", BlockReason.CATEGORY, "ads_trackers", 6))
        assertFalse(r.record("dns.google", BlockReason.BYPASS, null, 7))
        assertEquals(3, r.list().size)
    }

    @Test
    fun recentBlocksSurviveARestore() {
        val r = RecentBlocks(max = 2)
        r.replaceAll(listOf(RecentBlocks.Entry("a.fr", "BLACKLIST", null, 1), RecentBlocks.Entry("b.fr", "CATEGORY", "adult", 3), RecentBlocks.Entry("c.fr", "CATEGORY", "adult", 2)))
        assertEquals(listOf("b.fr", "c.fr"), r.list().map { it.site })
    }

    // ------------------------------------------------------------- demande de réactivation

    @Test
    fun reactivationRequestIsShownOncePerRequest() {
        assertFalse(ReactivationRequest.isNew(null, null))
        assertFalse(ReactivationRequest.isNew("", "2026-12-01T10:00:00Z"))
        assertTrue(ReactivationRequest.isNew("2026-12-01T10:00:00+00:00", null))
        assertFalse(ReactivationRequest.isNew("2026-12-01T10:00:00+00:00", "2026-12-01T10:00:00Z"))
        assertTrue("format PostgREST avec microsecondes", ReactivationRequest.isNew("2026-12-01T10:05:00.123456+00:00", "2026-12-01T10:00:00+00:00"))
        assertFalse(ReactivationRequest.isNew("pas une date", null))
    }

    // ------------------------------------------------------------- listes et noms

    @Test
    fun domainSetMatchesBySuffixOnLabelBoundaries() {
        val s = DomainSet.of("Exemple.FR.", "*.autre.org", "pas un domaine", "sans-point")
        assertEquals(2, s.size)
        assertEquals("exemple.fr", s.match("a.b.exemple.fr"))
        assertTrue(s.matches("autre.org"))
        assertFalse(s.matches("monexemple.fr"))
        assertFalse(s.matches("fr"))
        assertFalse(DomainSet.EMPTY.matches("exemple.fr"))
    }

    @Test
    fun listFormatAcceptsPlainHostsAndWildcardLines() {
        val s = DomainListParser.parse(
            """
            # liste d'exemple
            exemple.com
            0.0.0.0 pub.exemple.net   # format hosts
            127.0.0.1	traceur.exemple.org
            *.joker.exemple.io
            ligne avec trop de mots
            192.168.1.1 routeur.local
            http://pas-un-hote/
            """.trimIndent(),
        )
        assertEquals(4, s.size)
        for (h in listOf("www.exemple.com", "pub.exemple.net", "traceur.exemple.org", "a.joker.exemple.io")) assertTrue(h, s.matches(h))
        assertFalse(s.matches("routeur.local"))
    }

    @Test
    fun rulesAreNormalised() {
        assertEquals("exemple.fr", DomainRules.normalizeRule(" WWW.Exemple.fr. "))
        assertEquals("www.fr", DomainRules.normalizeRule("www.fr"))                 // « www » est ici le nom du site
        assertEquals("m.exemple.fr", DomainRules.normalizeRule("m.exemple.fr"))
        assertNull(DomainRules.normalizeRule("exemple"))
        assertNull(DomainRules.normalizeRule("exemple.fr/page"))
        assertNull(DomainRules.normalizeRule("a..fr"))
    }

    @Test
    fun siteNameKeepsTheMainDomain() {
        assertEquals("exemple.fr", SiteName.of("video.cdn.exemple.fr"))
        assertEquals("exemple.fr", SiteName.of("Exemple.FR."))
        assertEquals("bbc.co.uk", SiteName.of("www.bbc.co.uk"))
        assertEquals("uol.com.br", SiteName.of("a.b.uol.com.br"))
        assertEquals("impots.gouv.fr", SiteName.of("www.impots.gouv.fr"))
        assertEquals("googlevideo.com", SiteName.of("rr1---sn-xyz.googlevideo.com"))
        assertEquals("localhost", SiteName.of("localhost"))
    }

    @Test
    fun googleDomainListIsWellFormed() {
        assertTrue(GoogleDomains.DOMAINS.size >= 180)
        assertEquals(GoogleDomains.DOMAINS.size, GoogleDomains.DOMAINS.toSet().size)
        for (d in GoogleDomains.DOMAINS) assertEquals(d, d, DomainRules.normalizeHost(d))
        assertTrue(GoogleDomains.DOMAINS.containsAll(listOf("google.com", "google.fr", "google.co.uk", "google.com.br", "google.cat")))
    }
}
