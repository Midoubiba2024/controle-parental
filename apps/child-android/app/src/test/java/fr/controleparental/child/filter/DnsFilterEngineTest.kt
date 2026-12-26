package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsFilterEngine.BlockReason
import fr.controleparental.child.filter.DnsFilterEngine.Decision
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DnsFilterEngineTest {

    private val default = FilterPolicyData.SAFE_DEFAULT
    private val whitelistOnly = default.copy(whitelistOnly = true)

    private fun engine(
        policy: FilterPolicyData = default,
        allow: List<String> = emptyList(),
        block: List<String> = emptyList(),
    ) = DnsFilterEngine(
        FilterConfig.of(policy, allow.map { FilterRuleData(it, "allow") } + block.map { FilterRuleData(it, "block") }),
    )

    private fun blocked(reason: BlockReason, category: String? = null, rule: String? = null, silent: Boolean = false) =
        Decision.Block(category, reason, rule, silent)

    private fun DnsFilterEngine.ruleOf(host: String): String? = (decide(host) as Decision.Block).rule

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
    fun aRewriteTargetIsNeverRewritten() {
        // Avant : « restrict.youtube.com » correspondait par suffixe à « youtube.com »
        // et était réécrit vers… lui-même. Aucune cible n'est une clé de réécriture.
        for (t in DomainLists.REWRITE_TARGETS) {
            assertFalse(t, t in DomainLists.SAFE_SEARCH_REWRITE)
            assertFalse(t, t in DomainLists.YOUTUBE_HOSTS)
        }
        for (policy in listOf(default, default.copy(youtubeRestriction = "strict"))) {
            val e = engine(policy)
            for (t in DomainLists.REWRITE_TARGETS) assertEquals(t, Decision.Allow, e.decide(t))
        }
        // Même en mode « seulement les sites autorisés », moteurs autorisés : la cible
        // s'ouvre telle quelle, sans réécriture.
        val allEngines = listOf("google.com", "bing.com", "duckduckgo.com", "brave.com", "ecosia.org", "pixabay.com", "youtube.com")
        val strictWl = engine(whitelistOnly.copy(youtubeRestriction = "strict"), allow = allEngines)
        for (t in DomainLists.REWRITE_TARGETS) assertEquals(t, Decision.Allow, strictWl.decide(t))
    }

    @Test
    fun aDirectQueryToARewriteTargetFollowsTheNormalRules() {
        // Avant : toute cible de réécriture était autorisée d'office (étape « cible →
        // Allow ») : bloquer duckduckgo.com laissait safe.duckduckgo.com ouvert, et le
        // mode « seulement les sites autorisés » laissait ouverts les moteurs sécurisés.
        val bl = engine(block = listOf("duckduckgo.com", "bing.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "duckduckgo.com"), bl.decide("safe.duckduckgo.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "bing.com"), bl.decide("strict.bing.com"))

        val wl = engine(whitelistOnly, allow = listOf("lumni.fr"))
        for (h in listOf("safe.duckduckgo.com", "forcesafesearch.google.com", "restrict.youtube.com", "restrictmoderate.youtube.com", "strict.bing.com")) {
            assertEquals(h, blocked(BlockReason.WHITELIST_ONLY), wl.decide(h))
        }
        // Moteur dans la liste blanche : sa version sécurisée s'ouvre.
        assertEquals(Decision.Allow, engine(whitelistOnly, allow = listOf("duckduckgo.com")).decide("safe.duckduckgo.com"))
    }

    @Test
    fun blockingGoogleComKeepsAnAllowedCountryDomainOnSafeSearch() {
        val e = engine(block = listOf("google.com"), allow = listOf("google.fr"))
        assertEquals(Decision.Rewrite("forcesafesearch.google.com"), e.decide("www.google.fr"))
        assertEquals(Decision.Rewrite("forcesafesearch.google.com"), e.decide("google.fr"))
        // La cible, demandée DIRECTEMENT, suit la liste noire ; la réécriture de
        // www.google.fr marche quand même (DnsResolverCore résout la cible sans
        // passer par decide() : DnsResolverCoreTest).
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "google.com"), e.decide("forcesafesearch.google.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "google.com"), e.decide("www.google.com"))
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
    fun hostsGoogleSaysNotToRewriteAreNeverRewriteKeys() {
        for (h in listOf(
            "youtube.com", "restrict.youtube.com", "restrictmoderate.youtube.com", "youtu.be",
            "s.ytimg.com", "i.ytimg.com", "ytimg.com", "googleapis.com", "googlevideo.com",
        )) {
            assertFalse(h, h in DomainLists.YOUTUBE_HOSTS)
            assertFalse(h, h in DomainLists.SAFE_SEARCH_REWRITE)
        }
        val strict = engine(default.copy(youtubeRestriction = "strict"))
        for (h in listOf("youtube.com", "youtu.be", "s.ytimg.com")) assertEquals(h, Decision.Allow, strict.decide(h))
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
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "exemple.fr"), e.decide("exemple.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "exemple.fr"), e.decide("WWW.Exemple.FR."))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "exemple.fr"), e.decide("a.b.exemple.fr"))
        assertEquals("pas un sous-domaine", Decision.Allow, e.decide("monexemple.fr"))
        assertEquals(Decision.Allow, e.decide("exemple.fr.autre.org"))
    }

    @Test
    fun aRuleTypedWithWwwCoversTheWholeSite() {
        val e = engine(block = listOf("www.exemple.fr"), allow = listOf("www.pornhub.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "exemple.fr"), e.decide("exemple.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "exemple.fr"), e.decide("m.exemple.fr"))
        assertEquals("la liste blanche couvre aussi le site entier", Decision.Allow, e.decide("fr.pornhub.com"))
    }

    @Test
    fun blacklistWinsOverWhitelistAndEssentials() {
        val e = engine(allow = listOf("exemple.fr"), block = listOf("pub.exemple.fr", "gouv.fr"))
        assertEquals(Decision.Allow, e.decide("exemple.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "pub.exemple.fr"), e.decide("pub.exemple.fr"))
        assertEquals("le choix explicite du parent prime sur les essentiels", blocked(BlockReason.BLACKLIST, rule = "gouv.fr"), e.decide("impots.gouv.fr"))
    }

    @Test
    fun blacklistingASearchEngineOrYoutubeBlocksIt() {
        val e = engine(block = listOf("google.com", "youtube.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "google.com"), e.decide("www.google.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "youtube.com"), e.decide("www.youtube.com"))
        // Adresses annexes : l'appli YouTube et ses vidéos sont bloquées avec le site.
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "youtube.com"), e.decide("youtubei.googleapis.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "youtube.com"), e.decide("rr1---sn-xyz.googlevideo.com"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "youtube.com"), e.decide("i.ytimg.com"))
        assertEquals("les autres services Google ne sont pas touchés par « youtube.com »", Decision.Allow, e.decide("fonts.googleapis.com"))
    }

    @Test
    fun aBlacklistBlockNamesTheParentsRule() {
        // Le service présente à l'enfant (et à la demande d'accès) la RÈGLE du parent,
        // pas l'adresse technique : « youtube.com », pas « googlevideo.com ».
        val e = engine(block = listOf("youtube.com", "www.exemple.fr", "pub.autre.fr"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "youtube.com"), e.decide("rr1---sn.googlevideo.com"))
        assertEquals("youtube.com", e.ruleOf("youtubei.googleapis.com"))
        assertEquals("youtube.com", e.ruleOf("i.ytimg.com"))
        assertEquals("youtube.com", e.ruleOf("youtu.be"))
        assertEquals("exemple.fr", e.ruleOf("m.exemple.fr"))
        assertEquals("pub.autre.fr", e.ruleOf("x.pub.autre.fr"))
    }

    @Test
    fun theMostPreciseRuleIsNamed() {
        val e = engine(block = listOf("exemple.fr", "pub.exemple.fr"))
        assertEquals("pub.exemple.fr", e.ruleOf("a.pub.exemple.fr"))
        assertEquals("exemple.fr", e.ruleOf("www.exemple.fr"))
        // Une adresse annexe que le parent bloque AUSSI directement garde son propre
        // nom, quel que soit l'ordre des règles.
        for (rules in listOf(listOf("youtube.com", "ytimg.com"), listOf("ytimg.com", "youtube.com"))) {
            val y = engine(block = rules)
            assertEquals(rules.toString(), "ytimg.com", y.ruleOf("i.ytimg.com"))
            assertEquals(rules.toString(), "youtube.com", y.ruleOf("rr1.googlevideo.com"))
        }
        // Configuration construite sans table d'origine : la règle est le domaine trouvé.
        val bare = DnsFilterEngine(FilterConfig(default, DomainSet.EMPTY, DomainSet.of("exemple.fr")))
        assertEquals("exemple.fr", bare.ruleOf("m.exemple.fr"))
    }

    @Test
    fun inviolableHostsSurviveEvenAParentBlacklist() {
        val e = engine(whitelistOnly, block = listOf("supabase.co", "gstatic.com", "google.com", "android.com"))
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

    @Test fun assistantsIaBloquesSansToucherARechercheNiAuTelephone() {
        val e = engine(default.copy(blockedCategories = setOf("ai_assistants"), safeSearch = false))
        for (h in listOf("chatgpt.com", "www.chatgpt.com", "chat.openai.com", "gemini.google.com", "copilot.microsoft.com", "beta.character.ai"))
            assertEquals(h, blocked(BlockReason.CATEGORY, "ai_assistants"), e.decide(h))
        for (h in listOf("www.google.com", "www.bing.com", "play.google.com", "www.microsoft.com", "web.whatsapp.com"))
            assertFalse(h, e.decide(h) == blocked(BlockReason.CATEGORY, "ai_assistants"))
    }

    @Test
    fun everyCategoryHasAList() {
        // La console propose toutes les catégories et affiche leur nombre de sites
        // (apps/parent-web/src/lib/filterLists.ts, vérifié par check-filter.mjs).
        assertEquals(DomainLists.ALL_CATEGORIES, DomainLists.CATEGORIES.populated)
    }

    @Test
    fun importedListsBlockSitesFarBeyondTheWellKnownOnes() {
        val e = engine(default.copy(blockedCategories = DomainLists.ALL_CATEGORIES))
        // Sites présents dans les listes importées seulement (absents de listes-sites/base).
        assertEquals(blocked(BlockReason.CATEGORY, "adult"), e.decide("fr.motherless.com"))
        assertEquals(blocked(BlockReason.CATEGORY, "gambling"), e.decide("www.betfair.com"))
        assertEquals(blocked(BlockReason.CATEGORY, "weapons"), e.decide("www.naturabuy.fr"))
        assertEquals(blocked(BlockReason.CATEGORY, "social"), e.decide("api16-normal.tiktokv.com"))
    }

    @Test
    fun noCategoryEverBlocksHelpSchoolOrTheSystem() {
        val e = engine(default.copy(blockedCategories = DomainLists.ALL_CATEGORIES, safeSearch = false, youtubeRestriction = "off"))
        val always = listOf(
            "www.filsantejeunes.com", "www.onsexprime.fr", "www.planning-familial.org", "e-enfance.org", "www.119.gouv.fr",
            "fr.wikipedia.org", "fr.vikidia.org", "www.lumni.fr", "0750001a.index-education.net", "www.ecoledirecte.com", "www.doctolib.fr",
            "web.whatsapp.com", "mmg.whatsapp.net", "abc.supabase.co", "play.google.com", "www.google.com", "www.google.fr",
            "www.bing.com", "duckduckgo.com", "www.qwant.com", "www.youtube.com", "i.ytimg.com", "r1.googlevideo.com",
            "exemple.free.fr", "exemple.github.io",
        )
        for (h in always) assertEquals(h, Decision.Allow, e.decide(h))
    }

    @Test
    fun mostSpecificCategoryWins() {
        val lists = CategoryLists(mapOf("social" to DomainSet.of("exemple.com"), "adult" to DomainSet.of("x.exemple.com")))
        assertEquals("adult", lists.categoryOf("a.x.exemple.com"))
        assertEquals("social", lists.categoryOf("y.exemple.com"))
        assertEquals(null, lists.categoryOf("exemple.org"))
    }

    @Test
    fun technicalAddressesAreSilentWhateverTheReason() {
        // Avant : un traqueur bloqué par le mode « seulement les sites autorisés » (ou
        // par la liste noire) était présenté à l'enfant comme un site à demander.
        val wl = engine(whitelistOnly.copy(askToBrowse = true), allow = listOf("lumni.fr"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY, silent = true), wl.decide("doubleclick.net"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY, silent = true), wl.decide("stats.g.doubleclick.net"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY, silent = true), wl.decide("testsafebrowsing.appspot.com"))
        assertEquals("un site ordinaire n'est pas silencieux", blocked(BlockReason.WHITELIST_ONLY), wl.decide("exemple.fr"))

        val bl = engine(block = listOf("doubleclick.net"))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "doubleclick.net", silent = true), bl.decide("ad.doubleclick.net"))

        val cat = engine(default.copy(blockedCategories = setOf("ads_trackers", "malware", "adult")))
        assertEquals(blocked(BlockReason.CATEGORY, "ads_trackers", silent = true), cat.decide("doubleclick.net"))
        assertEquals(blocked(BlockReason.CATEGORY, "malware", silent = true), cat.decide("testsafebrowsing.appspot.com"))
        assertEquals(blocked(BlockReason.CATEGORY, "adult"), cat.decide("pornhub.com"))
        assertEquals(blocked(BlockReason.BYPASS, silent = true), cat.decide("dns.google"))
    }

    // ------------------------------------------------------------- autorisé pour la journée

    @Test
    fun aSiteAllowedForTodayBeatsTheBlacklistAndCategoriesUntilMidnight() {
        var now = 1_000L
        val rules = listOf(FilterRuleData("exemple.fr", "block"), FilterRuleData("youtube.com", "block"))
        val e = DnsFilterEngine(
            FilterConfig.of(whitelistOnly.copy(blockedCategories = setOf("social")), rules, listOf("www.exemple.fr", "tiktok.com", "youtube.com"), todayUntilMs = 2_000L),
            clock = { now },
        )
        assertEquals(Decision.Allow, e.decide("m.exemple.fr"))
        assertEquals(Decision.Allow, e.decide("www.tiktok.com"))
        assertEquals("les adresses annexes suivent", Decision.Allow, e.decide("r1.googlevideo.com"))
        assertEquals("YouTube reste en mode restreint", Decision.Rewrite("restrictmoderate.youtube.com"), e.decide("www.youtube.com"))
        assertEquals("un autre site reste fermé", blocked(BlockReason.WHITELIST_ONLY), e.decide("autre.fr"))
        assertEquals("jamais un résolveur chiffré", blocked(BlockReason.BYPASS, silent = true), e.decide("dns.google"))
        now = 2_000L // minuit, même hors ligne
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "exemple.fr"), e.decide("m.exemple.fr"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY), e.decide("www.tiktok.com"))
    }

    // ------------------------------------------------------------- seulement les sites autorisés

    @Test
    fun whitelistOnlyBlocksEverythingButTheListAndEssentials() {
        val e = engine(whitelistOnly, allow = listOf("lumni.fr"))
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
    fun whitelistOnlyWithAnEmptyListBlocksGoogle() {
        val e = engine(whitelistOnly)
        for (h in listOf("www.google.com", "google.fr", "www.youtube.com", "duckduckgo.com")) {
            assertEquals(h, blocked(BlockReason.WHITELIST_ONLY), e.decide(h))
        }
    }

    @Test
    fun whitelistOnlyWithGoogleAllowedStillForcesSafeSearch() {
        val e = engine(whitelistOnly, allow = listOf("google.fr", "youtube.com"))
        assertEquals(Decision.Rewrite("forcesafesearch.google.com"), e.decide("www.google.fr"))
        assertEquals(Decision.Rewrite("restrictmoderate.youtube.com"), e.decide("youtubei.googleapis.com"))
        assertEquals("les vidéos (adresse annexe) s'ouvrent avec le site", Decision.Allow, e.decide("rr1---sn-xyz.googlevideo.com"))
    }

    @Test
    fun pushNotificationHostsStayReachableInWhitelistOnlyMode() {
        // Hôtes de Firebase Cloud Messaging (firebase.google.com/docs/cloud-messaging/
        // network-configuration) : sans eux, plus aucune notification sur le téléphone.
        val e = engine(whitelistOnly)
        val fcm = listOf("mtalk.google.com", "mtalk4.google.com") + (1..8).map { "alt$it-mtalk.google.com" } + "android.apis.google.com"
        for (h in fcm) assertEquals(h, Decision.Allow, e.decide(h))
        assertEquals("google.com reste hors des essentiels", blocked(BlockReason.WHITELIST_ONLY), e.decide("google.com"))
        assertEquals(blocked(BlockReason.WHITELIST_ONLY), e.decide("alt9-mtalk.google.com"))
    }

    @Test
    fun publicContentHostingIsNotAnEssential() {
        // Avant : googleapis.com et googleusercontent.com étant « essentiels », tout
        // contenu public hébergé chez Google (seaux de stockage, scripts) restait
        // ouvert en mode « seulement les sites autorisés ».
        val e = engine(whitelistOnly, allow = listOf("lumni.fr"))
        for (h in listOf(
            "storage.googleapis.com", "mybucket.storage.googleapis.com", "firebasestorage.googleapis.com",
            "commondatastorage.googleapis.com", "script.googleusercontent.com",
        )) assertEquals(h, blocked(BlockReason.WHITELIST_ONLY), e.decide(h))
        for (h in listOf("play.googleapis.com", "lh3.googleusercontent.com", "fcm.googleapis.com", "firebaseinstallations.googleapis.com")) {
            assertEquals(h, Decision.Allow, e.decide(h))
        }
        assertEquals("le parent peut les autoriser", Decision.Allow, engine(whitelistOnly, allow = listOf("storage.googleapis.com")).decide("mybucket.storage.googleapis.com"))
        assertEquals("hors de ce mode, rien ne change", Decision.Allow, engine().decide("storage.googleapis.com"))
    }

    // ------------------------------------------------------------- contournements

    @Test
    fun canaryAndDiscoveryDomainsDoNotResolve() {
        val e = engine()
        assertEquals(blocked(BlockReason.BYPASS, silent = true), e.decide("use-application-dns.net"))
        assertEquals(blocked(BlockReason.BYPASS, silent = true), e.decide("_dns.resolver.arpa"))
    }

    @Test
    fun knownEncryptedResolversDoNotResolve() {
        val e = engine(allow = listOf("dns.google"))   // même la liste blanche n'y change rien
        for (h in listOf(
            "dns.google", "dns.google.com", "cloudflare-dns.com", "mozilla.cloudflare-dns.com",
            "chrome.cloudflare-dns.com", "one.one.one.one", "dns.quad9.net", "doh.opendns.com",
            "dns.adguard.com", "abc123.dns.nextdns.io", "dns.nextdns.io", "kids.dns0.eu", "doh.mullvad.net",
        )) assertEquals(h, blocked(BlockReason.BYPASS, silent = true), e.decide(h))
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
        assertEquals("les autres résolveurs restent bloqués", blocked(BlockReason.BYPASS, silent = true), e.decide("one.one.one.one"))
        e.setPrivateDnsHost(null)
        assertEquals(blocked(BlockReason.BYPASS, silent = true), e.decide("dns.google"))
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
    fun disabledFilterDoesNotRewriteGoogle() {
        val e = engine(default.copy(enabled = false, safeSearch = true, youtubeRestriction = "strict"))
        for (h in listOf("www.google.com", "google.fr", "www.bing.com", "www.youtube.com", "youtubei.googleapis.com")) {
            assertEquals(h, Decision.Allow, e.decide(h))
        }
    }

    @Test
    fun updateAppliesTheNewConfiguration() {
        val e = engine()
        assertEquals(Decision.Allow, e.decide("exemple.fr"))
        e.update(FilterConfig.of(default, listOf(FilterRuleData("exemple.fr", "block"))))
        assertEquals(blocked(BlockReason.BLACKLIST, rule = "exemple.fr"), e.decide("exemple.fr"))
        assertEquals(Decision.Allow, e.decide(""))
    }
}
