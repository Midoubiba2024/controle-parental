package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsFilterEngine.BlockReason
import fr.controleparental.child.filter.DnsFilterEngine.Decision.Block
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

    private fun state(
        running: Boolean = true, paused: Boolean = false, bypass: BypassDetector.Bypass? = null,
        suspended: Boolean = false, otherVpn: Boolean = false, desired: Boolean = true,
    ) = FilterState.of(
        running = running, paused = paused, bypass = bypass,
        suspendedForPrivateDns = suspended, otherVpn = otherVpn, desired = desired,
    )

    @Test
    fun aFilterThatWasNeverWantedIsJustOffEvenWithAnotherVpn() {
        // U3. AVANT : « autre VPN » remonté au parent (pastille rouge) alors que le
        // filtrage n'avait jamais été activé sur ce téléphone.
        assertEquals(FilterState.OFF, state(running = false, otherVpn = true, desired = false))
        assertEquals(FilterState.OFF, state(running = false, suspended = true, desired = false))
        assertEquals(FilterState.OTHER_VPN, state(running = false, otherVpn = true, desired = true))
        assertEquals("un tunnel qui tourne reste décrit tel quel", FilterState.ACTIVE, state(running = true, desired = false))
    }

    @Test
    fun filterStateCombinesTunnelAndBypass() {
        val bypass = BypassDetector.Bypass("private_dns", "dns.google")
        assertEquals(FilterState.ACTIVE, state())
        assertEquals(FilterState.BYPASSED, state(bypass = bypass))
        assertEquals("tunnel coupé : « coupé » prime", FilterState.OFF, state(running = false, bypass = bypass))
    }

    @Test
    fun filterStateCoversPauseSuspensionAndAnotherVpn() {
        val bypass = BypassDetector.Bypass("private_dns", null)
        assertEquals(FilterState.PAUSED, state(paused = true))
        assertEquals("la pause voulue par le parent prime sur le contournement", FilterState.PAUSED, state(paused = true, bypass = bypass))
        assertEquals(FilterState.SUSPENDED_PRIVATE_DNS, state(running = false, suspended = true, otherVpn = true))
        assertEquals(FilterState.OTHER_VPN, state(running = false, otherVpn = true))
        assertEquals(FilterState.OFF, state(running = false, paused = true))
        assertEquals("tunnel établi : ni suspendu ni « autre VPN »", FilterState.ACTIVE, state(suspended = true, otherVpn = true))
    }

    @Test
    fun filterStateSaysWhetherTheTunnelRunsAndWhatToReport() {
        assertEquals(
            setOf(FilterState.ACTIVE, FilterState.PAUSED, FilterState.BYPASSED),
            FilterState.entries.filter { it.tunnelUp }.toSet(),
        )
        val expected = mapOf(
            FilterState.ACTIVE to null, FilterState.PAUSED to null, FilterState.OFF to null,
            FilterState.BYPASSED to "private_dns", FilterState.SUSPENDED_PRIVATE_DNS to "private_dns",
            FilterState.OTHER_VPN to "other_vpn",
            // LOT 23 : suspendu faute d'amont (vpn_active = false) ; contrat partagé avec la console.
            FilterState.SUSPENDED_UPSTREAM to "upstream_unreachable",
        )
        for (s in FilterState.entries) assertEquals(s.name, expected.getValue(s), s.serverBypassReason)
        assertEquals(BypassDetector.REASON_PRIVATE_DNS, FilterState.BYPASSED.serverBypassReason)
    }

    @Test
    fun strictPrivateDnsSuspendsTheTunnelUnlessVpnLockdownIsOn() {
        val bypass = BypassDetector.Bypass("private_dns", "dns.google")
        assertTrue(PrivateDnsPolicy.shouldSuspend(bypass, lockdown = false))
        assertTrue("fournisseur inconnu, mode strict quand même", PrivateDnsPolicy.shouldSuspend(BypassDetector.Bypass("private_dns", null), lockdown = false))
        assertFalse("« Bloquer les connexions sans VPN » : on garde le tunnel", PrivateDnsPolicy.shouldSuspend(bypass, lockdown = true))
        assertFalse(PrivateDnsPolicy.shouldSuspend(null, lockdown = false))
        assertFalse(PrivateDnsPolicy.shouldSuspend(null, lockdown = true))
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

    private fun block(reason: BlockReason, category: String? = null, rule: String? = null, silent: Boolean = false) =
        Block(category, reason, rule, silent)

    private val blacklist = block(BlockReason.BLACKLIST)
    private val adult = block(BlockReason.CATEGORY, "adult")
    private val notListed = block(BlockReason.WHITELIST_ONLY)

    @Test
    fun noBlockedSiteNotificationWhenTheParentDisabledRequests() {
        val p = BlockNotifyPolicy()
        assertFalse(p.shouldNotify("exemple.fr", blacklist, askToBrowse = false, nowMs = 0))
        assertTrue(p.shouldNotify("exemple.fr", blacklist, askToBrowse = true, nowMs = 0))
    }

    @Test
    fun blockedSiteNotificationIsRateLimited() {
        val p = BlockNotifyPolicy(globalMs = 600_000, perSiteMs = 3_600_000)
        assertTrue(p.shouldNotify("a.fr", adult, true, 0))
        assertFalse("même site", p.shouldNotify("a.fr", adult, true, 1_000))
        assertFalse("autre site, mais trop tôt", p.shouldNotify("b.fr", notListed, true, 300_000))
        assertTrue("autre site, dix minutes après", p.shouldNotify("b.fr", notListed, true, 600_000))
        assertFalse("a.fr : encore dans son heure", p.shouldNotify("a.fr", adult, true, 1_300_000))
        assertTrue(p.shouldNotify("a.fr", adult, true, 3_600_000))
        p.clear()
        assertTrue("après clear(), plus aucune limite en cours", p.shouldNotify("a.fr", adult, true, 3_600_001))
    }

    @Test
    fun technicalBlocksAreNeverNotified() {
        val p = BlockNotifyPolicy()
        assertFalse(p.shouldNotify("doubleclick.net", block(BlockReason.CATEGORY, "ads_trackers", silent = true), true, 0))
        assertFalse(p.shouldNotify("mechant.example", block(BlockReason.CATEGORY, "malware", silent = true), true, 0))
        assertFalse(p.shouldNotify("doubleclick.net", block(BlockReason.WHITELIST_ONLY, silent = true), true, 0))
        assertFalse(p.shouldNotify("doubleclick.net", block(BlockReason.BLACKLIST, rule = "doubleclick.net", silent = true), true, 0))
        assertFalse(p.shouldNotify("dns.google", block(BlockReason.BYPASS, silent = true), true, 0))
        assertFalse("BYPASS n'est jamais demandable, même non marqué", p.shouldNotify("dns.google", block(BlockReason.BYPASS), true, 0))
        assertTrue("un refus technique ne consomme pas le quota", p.shouldNotify("a.fr", blacklist, true, 1))
    }

    @Test
    fun requestableMeansNotSilentAndNotABypass() {
        assertTrue(BlockNotifyPolicy.isRequestable(blacklist))
        assertTrue(BlockNotifyPolicy.isRequestable(adult))
        assertTrue(BlockNotifyPolicy.isRequestable(notListed))
        assertFalse(BlockNotifyPolicy.isRequestable(block(BlockReason.WHITELIST_ONLY, silent = true)))
        assertFalse(BlockNotifyPolicy.isRequestable(block(BlockReason.BYPASS)))
    }

    @Test
    fun silentWhitelistOnlyBlocksAreNeitherListedNorNotified() {
        // Avant : en mode « seulement les sites autorisés », un traqueur (doubleclick.net)
        // apparaissait dans « Sites bloqués — demander l'accès » et déclenchait l'alerte.
        val engine = DnsFilterEngine(FilterConfig.of(FilterPolicyData.SAFE_DEFAULT.copy(whitelistOnly = true, askToBrowse = true), emptyList()))
        val r = RecentBlocks()
        val p = BlockNotifyPolicy()
        for (h in listOf("doubleclick.net", "pagead2.googlesyndication.com", "testsafebrowsing.appspot.com")) {
            val b = engine.decide(h) as Block
            assertEquals(h, BlockReason.WHITELIST_ONLY, b.reason)
            assertFalse(h, r.record(h, b, 1))
            assertFalse(h, p.shouldNotify(RecentBlocks.requestTarget(h, b), b, askToBrowse = true, nowMs = 1))
        }
        assertTrue(r.list().isEmpty())
        val site = engine.decide("exemple.fr") as Block
        assertTrue("un vrai site reste demandable", r.record("exemple.fr", site, 2))
        assertTrue(p.shouldNotify(RecentBlocks.requestTarget("exemple.fr", site), site, askToBrowse = true, nowMs = 2))
    }

    // ------------------------------------------------------------- derniers sites bloqués

    @Test
    fun recentBlocksAreGroupedBySiteMostRecentFirstAndBounded() {
        val r = RecentBlocks(max = 3)
        assertTrue(r.record("www.a.fr", blacklist, 1))
        r.record("cdn.b.com", block(BlockReason.CATEGORY, "social"), 2)
        r.record("img.a.fr", blacklist, 3)          // même site que le premier
        assertEquals(listOf("a.fr", "b.com"), r.list().map { it.site })
        r.record("c.org", notListed, 4)
        r.record("d.org", notListed, 5)
        assertEquals("borné à 3, le plus ancien sort", listOf("d.org", "c.org", "a.fr"), r.list().map { it.site })
        assertFalse(r.record("doubleclick.net", block(BlockReason.CATEGORY, "ads_trackers", silent = true), 6))
        assertFalse(r.record("dns.google", block(BlockReason.BYPASS, silent = true), 7))
        assertEquals(3, r.list().size)
        assertEquals(RecentBlocks.Entry("d.org", "WHITELIST_ONLY", null, 5), r.list().first())
        r.clear()
        assertTrue(r.list().isEmpty())
    }

    @Test
    fun recentBlocksAreFiledUnderTheRequestTarget() {
        // La demande d'accès porte sur ce que le parent peut autoriser : sa RÈGLE quand
        // la liste noire bloque, sinon le site (YouTube pour ses adresses techniques).
        val r = RecentBlocks()
        r.record("rr3---sn-x.googlevideo.com", notListed, 1)
        r.record("i.ytimg.com", notListed, 2)
        r.record("pub.exemple.fr", block(BlockReason.BLACKLIST, rule = "pub.exemple.fr"), 3)
        r.record("rr1.googlevideo.com", block(BlockReason.BLACKLIST, rule = "youtube.com"), 4)
        assertEquals(listOf("youtube.com", "pub.exemple.fr"), r.list().map { it.site })
        assertEquals("youtube.com", RecentBlocks.requestTarget("youtubei.googleapis.com", notListed))
        assertEquals("exemple.fr", RecentBlocks.requestTarget("www.exemple.fr", block(BlockReason.BLACKLIST, rule = "exemple.fr")))
        assertEquals("pub.exemple.fr", RecentBlocks.requestTarget("a.pub.exemple.fr", block(BlockReason.BLACKLIST, rule = "pub.exemple.fr")))
        assertEquals("exemple.fr", RecentBlocks.requestTarget("a.pub.exemple.fr", notListed))
    }

    @Test
    fun aRequestForPublicContentHostingNamesThatHostNotTheWholeProvider() {
        // U5. AVANT : la demande portait sur « googleapis.com » / « googleusercontent.com » :
        // l'accepter aurait ouvert tous les services Google, essentiels compris.
        val wl = block(BlockReason.WHITELIST_ONLY)
        assertEquals("firebasestorage.googleapis.com", RecentBlocks.requestTarget("firebasestorage.googleapis.com", wl))
        assertEquals("storage.googleapis.com", RecentBlocks.requestTarget("mon-seau.storage.googleapis.com", wl))
        assertEquals("script.googleusercontent.com", RecentBlocks.requestTarget("script.googleusercontent.com", wl))
        assertEquals("la règle du parent prime", "exemple.fr",
            RecentBlocks.requestTarget("firebasestorage.googleapis.com", block(BlockReason.BLACKLIST, rule = "exemple.fr")))
    }

    @Test
    fun aRequestTargetIsNeverAnEssentialEntry() {
        // Tout hôte que le moteur peut bloquer sans règle du parent (mode « seulement les
        // sites autorisés » ou catégorie) donne une cible qui n'est pas une entrée des
        // essentiels ni des inviolables.
        val engine = DnsFilterEngine(FilterConfig.of(FilterPolicyData.SAFE_DEFAULT.copy(whitelistOnly = true), emptyList()))
        val hosts = listOf(
            "firebasestorage.googleapis.com", "storage.googleapis.com", "a.storage.googleapis.com",
            "commondatastorage.googleapis.com", "script.googleusercontent.com", "maps.google.com", "exemple.fr",
        )
        val protected = setOf(
            "android.com", "gstatic.com", "googleapis.com", "googleusercontent.com", "play.google.com",
            "gvt1.com", "gvt2.com", "supabase.co", "supabase.com",
        )
        for (h in hosts) {
            val d = engine.decide(h)
            assertTrue(h, d is Block)
            val target = RecentBlocks.requestTarget(h, d as Block)
            assertFalse("$h → $target", target in protected)
            assertFalse("$h → $target", DomainLists.ESSENTIAL.matches(target) && !DomainLists.USER_CONTENT_HOSTING.matches(target))
        }
    }

    @Test
    fun unseenCountsSitesNewToTheListSinceTheChildLooked() {
        val r = RecentBlocks(max = 3)
        assertEquals(0, r.unseen)
        r.record("www.a.fr", blacklist, 1)
        r.record("img.a.fr", blacklist, 2)                      // même site : pas nouveau
        r.record("b.fr", blacklist, 3)
        assertEquals(2, r.unseen)
        r.markSeen()
        assertEquals(0, r.unseen)
        r.record("a.fr", blacklist, 4)                          // déjà dans la liste : pas nouveau
        assertEquals(0, r.unseen)
        r.record("doubleclick.net", block(BlockReason.WHITELIST_ONLY, silent = true), 5)
        assertEquals("un blocage non demandable ne compte pas", 0, r.unseen)
        r.record("c.fr", blacklist, 6)
        r.record("d.fr", blacklist, 7)                          // fait sortir b.fr (le plus ancien)
        assertEquals(2, r.unseen)
        r.record("e.fr", blacklist, 8)                          // fait sortir a.fr
        r.record("f.fr", blacklist, 9)                          // fait sortir c.fr, encore jamais vu
        assertEquals("seuls les sites encore présents comptent", 3, r.unseen)
        r.record("b.fr", blacklist, 10)                         // revenu après être sorti : nouveau
        assertEquals(3, r.unseen)
        assertEquals(listOf("b.fr", "f.fr", "e.fr"), r.list().map { it.site })
        r.clear()
        assertEquals(0, r.unseen)
    }

    @Test
    fun restoringTheListKeepsOnlyUnseenSitesThatAreStillThere() {
        val r = RecentBlocks(max = 3)
        assertEquals(0, r.unseen)
        r.replaceAll(listOf(RecentBlocks.Entry("a.fr", "BLACKLIST", null, 1)))
        assertEquals("une liste restaurée n'est pas « nouvelle »", 0, r.unseen)
        r.record("b.fr", blacklist, 2)
        r.record("c.fr", blacklist, 3)
        r.replaceAll(listOf(RecentBlocks.Entry("a.fr", "BLACKLIST", null, 1), RecentBlocks.Entry("b.fr", "BLACKLIST", null, 2)))
        assertEquals(1, r.unseen)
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
    fun aSiteAllowedForTodayClosesAtLocalMidnight() {
        val paris = java.time.ZoneId.of("Europe/Paris")
        // 23 h 30 UTC le 26 = 0 h 30 à Paris le 27 : l'accord vaut toute la journée du 27.
        val json = org.json.JSONObject("""{"rules":[],"today":[{"allow_domain":"exemple.fr","created_at":"2026-12-26T23:30:00+00:00"}]}""")
        val c = FilterClient.parseConfig(json, paris)
        assertEquals(java.time.Instant.parse("2026-12-27T23:00:00Z").toEpochMilli(), c.todayUntilMs)
        assertTrue(c.allowedToday("www.exemple.fr", c.todayUntilMs - 1))
        assertFalse(c.allowedToday("www.exemple.fr", c.todayUntilMs))
        val none = FilterClient.parseConfig(org.json.JSONObject("""{"rules":[]}"""), paris)
        assertFalse("ancien cache, sans accord du jour", none.allowedToday("exemple.fr", 0L))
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
        assertEquals("adresse technique de YouTube : regroupée sous YouTube", "youtube.com", SiteName.of("rr1---sn-xyz.googlevideo.com"))
        assertEquals("localhost", SiteName.of("localhost"))
    }

    @Test
    fun youtubeTechnicalAddressesAreGroupedUnderYoutube() {
        // Avant : « googleapis.com », « ytimg.com », « googlevideo.com » — l'enfant
        // demandait l'accès à une adresse technique que le parent ne reconnaît pas.
        for (h in listOf(
            "youtubei.googleapis.com", "youtube.googleapis.com", "i.ytimg.com", "s.ytimg.com",
            "rr3---sn-x.googlevideo.com", "youtu.be", "www.youtube-nocookie.com",
            "www.youtube.com", "m.youtube.com", "YouTube.com.",
        )) assertEquals(h, "youtube.com", SiteName.of(h))
        assertEquals("fonts.googleapis.com reste googleapis.com", "googleapis.com", SiteName.of("fonts.googleapis.com"))
        assertEquals("pas un sous-domaine", "myoutube.com", SiteName.of("www.myoutube.com"))
        assertEquals("youtube.com.evil.example", "evil.example", SiteName.of("youtube.com.evil.example"))
    }

    @Test
    fun siteAliasesAreYoutubeAndItsCompanions() {
        for (d in listOf("youtube.com") + DomainLists.COMPANIONS.getValue("youtube.com")) assertTrue(d, DomainLists.SITE_ALIASES.matches(d))
        assertEquals(1 + DomainLists.COMPANIONS.getValue("youtube.com").size, DomainLists.SITE_ALIASES.size)
    }

    @Test
    fun googleDomainListIsWellFormed() {
        assertTrue(GoogleDomains.DOMAINS.size >= 180)
        assertEquals(GoogleDomains.DOMAINS.size, GoogleDomains.DOMAINS.toSet().size)
        for (d in GoogleDomains.DOMAINS) assertEquals(d, d, DomainRules.normalizeHost(d))
        assertTrue(GoogleDomains.DOMAINS.containsAll(listOf("google.com", "google.fr", "google.co.uk", "google.com.br", "google.cat")))
    }
}
