package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsFilterEngine.BlockReason
import fr.controleparental.child.filter.DnsFilterEngine.Decision
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DnsFilterEngineTest {

    private val default = FilterPolicyData.SAFE_DEFAULT

    private fun engine(
        policy: FilterPolicyData = default,
        allow: List<String> = emptyList(),
        block: List<String> = emptyList(),
    ) = DnsFilterEngine(
        FilterConfig.of(policy, allow.map { FilterRuleData(it, "allow") } + block.map { FilterRuleData(it, "block") }),
    )

    private fun blocked(reason: BlockReason, category: String? = null) = Decision.Block(category, reason)

    // ------------------------------------------------------------- recherche sécurisée

    @Test
    fun defaultPolicyRewritesSearchEnginesToTheirSafeHost() {
        val e = engine()
        assertEquals(Decision.Rewrite("forcesafesearch.google.com"), e.decide("www.google.com"))
        assertEquals(Decision.Rewrite("forcesafesearch.google.com"), e.decide("google.com"))
        assertEquals(Decision.Rewrite("strict.bing.com"), e.decide("www.bing.com"))
        assertEquals(Decision.Rewrite("strict.bing.com"), e.decide("edgeservices.bing.com"))
        assertEquals(Decision.Rewrite("safe.duckduckgo.com"), e.decide("duckduckgo.com"))
        assertEquals(Decision.Rewrite("forcesafe.search.brave.com"), e.decide("search.brave.com"))
        assertEquals(Decision.Rewrite("strict-safe-search.ecosia.org"), e.decide("www.ecosia.org"))
    }

    @Test
    fun everyOfficialGoogleCountryDomainIsCovered() {
        val e = engine()
        for (d in GoogleDomains.DOMAINS) {
            assertEquals(d, Decision.Rewrite("forcesafesearch.google.com"), e.decide(d))
            assertEquals(d, Decision.Rewrite("forcesafesearch.google.com"), e.decide("www.$d"))
        }
        // Quelques domaines nationaux que l'ancienne liste (4 hôtes) laissait passer.
        for (d in listOf("google.de", "www.google.co.uk", "www.google.com.br", "google.be", "www.google.ch", "www.google.ca")) {
            assertTrue(d, e.decide(d) is Decision.Rewrite)
        }
    }

    @Test
    fun aRewriteTargetIsNeverRewrittenNorBlocked() {
        // Avant : « restrict.youtube.com » correspondait par suffixe à « youtube.com »
        // et était réécrit vers… lui-même.
        val strict = engine(default.copy(youtubeRestriction = "strict", whitelistOnly = true))
        for (t in DomainLists.REWRITE_TARGETS) assertEquals(t, Decision.Allow, strict.decide(t))
        assertEquals(Decision.Allow, engine().decide("restrictmoderate.youtube.com"))
        assertEquals(Decision.Allow, engine().decide("forcesafesearch.google.com"))
    }

    @Test
    fun rewriteIsExactNeverBySuffix() {
        val e = engine()
        // Autres services Google : résolus normalement (sinon Maps, Gmail… casseraient).
        for (h in listOf("maps.google.com", "mail.google.com", "accounts.google.com", "play.google.com", "images.google.com.evil.example")) {
            assertEquals(h, Decision.Allow, e.decide(h))
        }
        // Hôtes YouTube que Google demande de NE PAS réécrire.
        for (h in listOf("youtube.com", "youtu.be", "s.ytimg.com", "i.ytimg.com", "googleapis.com", "www.googleapis.com", "rr3---sn-abc.googlevideo.com", "accounts.youtube.com")) {
            assertEquals(h, Decision.Allow, e.decide(h))
        }
    }

    @Test
    fun youtubeAppAndSiteFollowTheRestrictionMode() {
        val hosts = listOf("www.youtube.com", "m.youtube.com", "youtubei.googleapis.com", "youtube.googleapis.com", "www.youtube-nocookie.com")
        val moderate = engine()
        val strict = engine(default.copy(youtubeRestriction = "strict"))
        val off = engine(default.copy(youtubeRestriction = "off"))
        for (h in hosts) {
            assertEquals(h, Decision.Rewrite("restrictmoderate.youtube.com"), moderate.decide(h))
            assertEquals(h, Decision.Rewrite("restrict.youtube.com"), strict.decide(h))
            assertEquals(h, Decision.Allow, off.decide(h))
        }
    }

    @Test
    fun safeSearchOffLeavesSearchEnginesAlone() {
        val e = engine(default.copy(safeSearch = false))
        assertEquals(Decision.Allow, e.decide("www.google.com"))
        assertEquals(Decision.Allow, e.decide("www.bing.com"))
        assertEquals("YouTube reste réglé à part", Decision.Rewrite("restrictmoderate.youtube.com"), e.decide("www.youtube.com"))
    }

    @Test
    fun whitelistingASearchEngineKeepsSafeSearch() {
        val e = engine(allow = listOf("google.com", "bing.com", "youtube.com"))
        assertEquals(Decision.Rewrite("forcesafesearch.google.com"), e.decide("www.google.com"))
        assertEquals(Decision.Rewrite("strict.bing.com"), e.decide("bing.com"))
        assertEquals(Decision.Rewrite("restrictmoderate.youtube.com"), e.decide("www.youtube.com"))
    }

    // ------------------------------------------------------------- listes du parent

    @Test
    fun blacklistBlocksTheDomainAndItsSubdomainsOnly() {
        val e = engine(block = listOf("exemple.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("exemple.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("WWW.Exemple.FR."))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("a.b.exemple.fr"))
        assertEquals("pas un sous-domaine", Decision.Allow, e.decide("monexemple.fr"))
        assertEquals(Decision.Allow, e.decide("exemple.fr.autre.org"))
    }

    @Test
    fun aRuleTypedWithWwwCoversTheWholeSite() {
        val e = engine(block = listOf("www.exemple.fr"), allow = listOf("www.pornhub.com"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("exemple.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("m.exemple.fr"))
        assertEquals("la liste blanche couvre aussi le site entier", Decision.Allow, e.decide("fr.pornhub.com"))
    }

    @Test
    fun blacklistWinsOverWhitelistAndEssentials() {
        val e = engine(allow = listOf("exemple.fr"), block = listOf("pub.exemple.fr", "gouv.fr"))
        assertEquals(Decision.Allow, e.decide("exemple.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("pub.exemple.fr"))
        assertEquals("le choix explicite du parent prime sur les essentiels", blocked(BlockReason.BLACKLIST), e.decide("impots.gouv.fr"))
    }

    @Test
    fun blacklistingASearchEngineOrYoutubeBlocksIt() {
        val e = engine(block = listOf("google.com", "youtube.com"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("www.google.com"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("www.youtube.com"))
        // Adresses annexes : l'appli YouTube et ses vidéos sont bloquées avec le site.
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("youtubei.googleapis.com"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("rr1---sn-xyz.googlevideo.com"))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("i.ytimg.com"))
        assertEquals("les autres services Google ne sont pas touchés par « youtube.com »", Decision.Allow, e.decide("fonts.googleapis.com"))
    }

    @Test
    fun inviolableHostsSurviveEvenAParentBlacklist() {
        val e = engine(default.copy(whitelistOnly = true), block = listOf("supabase.co", "gstatic.com", "google.com", "android.com"))
        for (h in listOf("abc.supabase.co", "connectivitycheck.gstatic.com", "clients3.google.com", "time.android.com", "connectivitycheck.android.com")) {
            assertEquals(h, Decision.Allow, e.decide(h))
        }
    }

    // ------------------------------------------------------------- catégories

    @Test
    fun blockedCategoryBlocksAndNamesTheCategory() {
        val e = engine(default.copy(blockedCategories = setOf("adult", "gambling")))
        assertEquals(blocked(BlockReason.CATEGORY, "adult"), e.decide("fr.pornhub.com"))
        assertEquals(blocked(BlockReason.CATEGORY, "gambling"), e.decide("www.winamax.fr"))
        assertEquals("catégorie non cochée", Decision.Allow, e.decide("www.tiktok.com"))
    }

    @Test
    fun whitelistOverridesACategory() {
        val e = engine(default.copy(blockedCategories = setOf("social")), allow = listOf("instagram.com"))
        assertEquals(Decision.Allow, e.decide("www.instagram.com"))
        assertEquals(blocked(BlockReason.CATEGORY, "social"), e.decide("www.tiktok.com"))
    }

    @Test
    fun categoriesWithoutAListBlockNothing() {
        // La console affiche ces catégories comme « liste à venir » (lib/filter.ts,
        // CATEGORIES_WITHOUT_LIST). Si ce test change, mettre la console à jour.
        assertEquals(setOf("weapons", "hate"), DomainLists.ALL_CATEGORIES - DomainLists.CATEGORIES.populated)
    }

    @Test
    fun mostSpecificCategoryWins() {
        val lists = CategoryLists(mapOf("social" to DomainSet.of("exemple.com"), "adult" to DomainSet.of("x.exemple.com")))
        assertEquals("adult", lists.categoryOf("a.x.exemple.com"))
        assertEquals("social", lists.categoryOf("y.exemple.com"))
        assertEquals(null, lists.categoryOf("exemple.org"))
    }

    // ------------------------------------------------------------- seulement les sites autorisés

    @Test
    fun whitelistOnlyBlocksEverythingButTheListAndEssentials() {
        val e = engine(default.copy(whitelistOnly = true), allow = listOf("lumni.fr"))
        assertEquals(Decision.Allow, e.decide("www.lumni.fr"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY), e.decide("exemple.fr"))
        // Avant : Google, Bing et YouTube restaient ouverts dans ce mode (réécrits
        // avant le contrôle de la liste blanche).
        assertEquals(blocked(BlockReason.WHITELIST_ONLY), e.decide("www.google.com"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY), e.decide("www.bing.com"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY), e.decide("www.youtube.com"))
        assertEquals("l'appli YouTube n'échappe pas au mode", blocked(BlockReason.WHITELIST_ONLY), e.decide("youtubei.googleapis.com"))
        // Le système du téléphone continue de fonctionner.
        for (h in listOf("play.googleapis.com", "mtalk.google.com", "android.clients.google.com", "www.gstatic.com", "play.google.com", "www.service-public.fr")) {
            assertEquals(h, Decision.Allow, e.decide(h))
        }
    }

    @Test
    fun whitelistOnlyWithGoogleAllowedStillForcesSafeSearch() {
        val e = engine(default.copy(whitelistOnly = true), allow = listOf("google.fr", "youtube.com"))
        assertEquals(Decision.Rewrite("forcesafesearch.google.com"), e.decide("www.google.fr"))
        assertEquals(Decision.Rewrite("restrictmoderate.youtube.com"), e.decide("youtubei.googleapis.com"))
        assertEquals("les vidéos (adresse annexe) s'ouvrent avec le site", Decision.Allow, e.decide("rr1---sn-xyz.googlevideo.com"))
    }

    // ------------------------------------------------------------- contournements

    @Test
    fun canaryAndDiscoveryDomainsDoNotResolve() {
        val e = engine()
        assertEquals(blocked(BlockReason.BYPASS), e.decide("use-application-dns.net"))
        assertEquals(blocked(BlockReason.BYPASS), e.decide("_dns.resolver.arpa"))
    }

    @Test
    fun knownEncryptedResolversDoNotResolve() {
        val e = engine(allow = listOf("dns.google"))   // même la liste blanche n'y change rien
        for (h in listOf(
            "dns.google", "dns.google.com", "cloudflare-dns.com", "mozilla.cloudflare-dns.com",
            "chrome.cloudflare-dns.com", "one.one.one.one", "dns.quad9.net", "doh.opendns.com",
            "dns.adguard.com", "abc123.dns.nextdns.io", "dns.nextdns.io", "kids.dns0.eu", "doh.mullvad.net",
        )) assertEquals(h, blocked(BlockReason.BYPASS), e.decide(h))
        // Le site d'un fournisseur n'est pas son résolveur.
        assertEquals(Decision.Allow, e.decide("www.cloudflare.com"))
        assertEquals(Decision.Allow, e.decide("nextdns.io"))
    }

    @Test
    fun configuredPrivateDnsHostStaysResolvable() {
        // Le contournement par « DNS privé » est SIGNALÉ (état « contourné ») : on ne
        // le transforme pas en panne d'Internet en empêchant ce nom de se résoudre.
        val e = engine()
        e.setPrivateDnsHost("DNS.Google.")
        assertEquals(Decision.Allow, e.decide("dns.google"))
        assertEquals("les autres résolveurs restent bloqués", blocked(BlockReason.BYPASS), e.decide("one.one.one.one"))
        e.setPrivateDnsHost(null)
        assertEquals(blocked(BlockReason.BYPASS), e.decide("dns.google"))
    }

    // ------------------------------------------------------------- filtrage désactivé

    @Test
    fun disabledFilterTouchesNothing() {
        val e = engine(default.copy(enabled = false, whitelistOnly = true), block = listOf("exemple.fr"))
        for (h in listOf("exemple.fr", "www.google.com", "www.pornhub.com", "dns.google", "use-application-dns.net", "www.youtube.com")) {
            assertEquals(h, Decision.Allow, e.decide(h))
        }
    }

    @Test
    fun updateAppliesTheNewConfiguration() {
        val e = engine()
        assertEquals(Decision.Allow, e.decide("exemple.fr"))
        e.update(FilterConfig.of(default, listOf(FilterRuleData("exemple.fr", "block"))))
        assertEquals(blocked(BlockReason.BLACKLIST), e.decide("exemple.fr"))
        assertEquals(Decision.Allow, e.decide(""))
    }
}
