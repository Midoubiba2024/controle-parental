package fr.controleparental.child.filter

import fr.controleparental.child.filter.DnsResolverCore.Action
import fr.controleparental.child.filter.DnsTestSupport.FakeUpstream
import fr.controleparental.child.filter.DnsTestSupport.Owner
import fr.controleparental.child.filter.DnsTestSupport.Rr
import fr.controleparental.child.filter.DnsTestSupport.ip4
import fr.controleparental.child.filter.DnsTestSupport.ip6
import fr.controleparental.child.filter.DnsTestSupport.query
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DnsResolverCoreTest {

    private val safeGoogle = ip4(216, 239, 38, 120)
    private val realGoogle = ip4(142, 250, 0, 1)
    private val moderateYoutube = ip4(216, 239, 38, 119)
    private var now = 1_000_000L

    private fun upstream() = FakeUpstream().apply {
        zone["forcesafesearch.google.com" to DnsPacket.TYPE_A] = listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 3600, safeGoogle))
        zone["forcesafesearch.google.com" to DnsPacket.TYPE_AAAA] = listOf(Rr(Owner.Question, DnsPacket.TYPE_AAAA, 3600, ip6(0x78)))
        zone["www.google.com" to DnsPacket.TYPE_A] = listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 60, realGoogle))
        zone["www.google.com" to DnsPacket.TYPE_HTTPS] = listOf(Rr(Owner.Question, DnsPacket.TYPE_HTTPS, 60, byteArrayOf(0, 1, 0)))
        zone["restrictmoderate.youtube.com" to DnsPacket.TYPE_A] = listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 10, moderateYoutube))
        zone["strict.bing.com" to DnsPacket.TYPE_A] = listOf(
            Rr(Owner.Question, DnsPacket.TYPE_CNAME, 600, DnsPacket.encodeName("strict.bing.net")!!),
            Rr(Owner.Name("strict.bing.net"), DnsPacket.TYPE_A, 200, ip4(204, 79, 197, 220)),
        )
        zone["exemple.fr" to DnsPacket.TYPE_A] = listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 60, ip4(93, 184, 216, 34)))
    }

    private fun core(
        up: FakeUpstream,
        policy: FilterPolicyData = FilterPolicyData.SAFE_DEFAULT,
        rules: List<FilterRuleData> = emptyList(),
    ) = DnsResolverCore(DnsFilterEngine(FilterConfig.of(policy, rules)), up, clock = { now })

    private fun addresses(resp: ByteArray?, type: Int = DnsPacket.TYPE_A): List<ByteArray> =
        DnsPacket.extractAddresses(resp!!, type)!!.rdatas

    // ------------------------------------------------------------- défaut 1 : Google et YouTube répondent

    @Test
    fun googleAnswersWithTheSafeSearchAddressUnderTheAskedName() {
        val up = upstream()
        val out = core(up).handle(query("www.google.com", DnsPacket.TYPE_A, id = 0x77))
        val resp = out.response!!
        // AVANT (bloquant) : un CNAME seul, sans aucune adresse → Google injoignable.
        val records = DnsPacket.parseAnswers(resp)!!.records
        assertTrue("la réponse contient au moins une ADRESSE", records.any { it.type == DnsPacket.TYPE_A })
        assertEquals("www.google.com", records.single().name)
        assertArrayEquals(safeGoogle, records.single().rdata)
        assertEquals(0x77, DnsPacket.id(resp))
        assertEquals(DnsPacket.RCODE_OK, DnsPacket.rcode(resp))
        assertEquals("la cible a été résolue en amont, pas le nom d'origine", listOf("forcesafesearch.google.com" to DnsPacket.TYPE_A), up.asked)
        assertEquals(Action.REWRITTEN, out.event!!.action)
        assertEquals("www.google.com", out.event!!.host)
    }

    @Test
    fun ipv6QueryGetsTheSafeIpv6Address() {
        val up = upstream()
        val resp = core(up).handle(query("google.fr", DnsPacket.TYPE_AAAA)).response
        assertArrayEquals(ip6(0x78), addresses(resp, DnsPacket.TYPE_AAAA).single())
        assertEquals(listOf("forcesafesearch.google.com" to DnsPacket.TYPE_AAAA), up.asked)
    }

    @Test
    fun targetWithoutIpv6GivesNoDataNotTheUnfilteredAddress() {
        val up = upstream()                                    // strict.bing.com n'a pas d'AAAA ici
        val resp = core(up).handle(query("www.bing.com", DnsPacket.TYPE_AAAA)).response!!
        assertEquals(DnsPacket.RCODE_OK, DnsPacket.rcode(resp))
        assertEquals(0, DnsPacket.parseAnswers(resp)!!.records.size)
        assertEquals("bing.com lui-même n'a jamais été demandé en amont", listOf("strict.bing.com" to DnsPacket.TYPE_AAAA), up.asked)
    }

    @Test
    fun cnameChainOfTheTargetIsFlattened() {
        val resp = core(upstream()).handle(query("bing.com", DnsPacket.TYPE_A)).response
        val rec = DnsPacket.parseAnswers(resp!!)!!.records.single()
        assertEquals("bing.com", rec.name)
        assertArrayEquals(ip4(204, 79, 197, 220), rec.rdata)
    }

    @Test
    fun youtubeAppHostIsAnsweredWithTheRestrictedAddress() {
        val up = upstream()
        val c = core(up)
        for (h in listOf("youtubei.googleapis.com", "www.youtube.com", "m.youtube.com")) {
            assertArrayEquals(h, moderateYoutube, addresses(c.handle(query(h, DnsPacket.TYPE_A)).response).single())
        }
        assertTrue("jamais de boucle : la cible n'est demandée qu'en amont", up.asked.all { it.first == "restrictmoderate.youtube.com" })
    }

    @Test
    fun rewriteTtlIsBounded() {
        val c = core(upstream())
        fun ttl(host: String) = DnsPacket.parseAnswers(c.handle(query(host, DnsPacket.TYPE_A)).response!!)!!.records.single().ttl
        assertEquals("3600 s en amont → plafonné", DnsResolverCore.MAX_TTL_S, ttl("www.google.com"))
        assertEquals("10 s en amont → plancher", DnsResolverCore.MIN_TTL_S, ttl("www.youtube.com"))
        assertEquals(200L, ttl("www.bing.com"))
    }

    @Test
    fun httpsAndSvcbRecordsOfARewrittenHostGiveNoData() {
        // Un enregistrement HTTPS (type 65) donnerait au navigateur les adresses du
        // service NON filtré.
        val up = upstream()
        val c = core(up)
        for (type in listOf(DnsPacket.TYPE_HTTPS, DnsPacket.TYPE_SVCB, DnsPacket.TYPE_ANY, DnsPacket.TYPE_CNAME)) {
            val resp = c.handle(query("www.google.com", type)).response!!
            assertEquals(DnsPacket.RCODE_OK, DnsPacket.rcode(resp))
            assertEquals(0, DnsPacket.parseAnswers(resp)!!.records.size)
        }
        assertTrue("rien n'a été demandé en amont", up.asked.isEmpty())
        // Hôte non réécrit : son enregistrement HTTPS passe normalement.
        val plain = core(up, FilterPolicyData.SAFE_DEFAULT.copy(safeSearch = false))
        assertEquals(1, DnsPacket.parseAnswers(plain.handle(query("www.google.com", DnsPacket.TYPE_HTTPS)).response!!)!!.records.size)
    }

    @Test
    fun unreachableTargetFailsClosedThenServesARecentAnswer() {
        val up = upstream()
        val c = core(up)
        up.down = true
        val fail = c.handle(query("www.google.com", DnsPacket.TYPE_A))
        assertEquals("SERVFAIL, jamais l'adresse non filtrée", DnsPacket.RCODE_SERVFAIL, DnsPacket.rcode(fail.response!!))
        assertNull(fail.event)
        up.down = false
        assertArrayEquals(safeGoogle, addresses(c.handle(query("www.google.com", DnsPacket.TYPE_A)).response).single())
        // Panne amont 10 minutes plus tard (cache expiré) : la réponse récente sert encore.
        up.down = true
        now += 10 * 60_000L
        assertArrayEquals(safeGoogle, addresses(c.handle(query("www.google.com", DnsPacket.TYPE_A)).response).single())
        // Deux heures plus tard : trop vieux, on échoue fermé.
        now += 2 * 60 * 60_000L
        assertEquals(DnsPacket.RCODE_SERVFAIL, DnsPacket.rcode(c.handle(query("www.google.com", DnsPacket.TYPE_A)).response!!))
    }

    @Test
    fun targetIsCachedForItsBoundedLifetime() {
        val up = upstream()
        val c = core(up)
        repeat(5) { c.handle(query("www.google.com", DnsPacket.TYPE_A)) }
        c.handle(query("google.de", DnsPacket.TYPE_A))
        assertEquals(1, up.asked.size)
        now += (DnsResolverCore.MAX_TTL_S + 1) * 1000
        c.handle(query("www.google.com", DnsPacket.TYPE_A))
        assertEquals(2, up.asked.size)
    }

    @Test
    fun upstreamErrorOnTheTargetIsNotAnAddress() {
        val up = upstream().apply { rcode = DnsPacket.RCODE_NXDOMAIN }
        assertEquals(DnsPacket.RCODE_SERVFAIL, DnsPacket.rcode(core(up).handle(query("www.google.com", DnsPacket.TYPE_A)).response!!))
    }

    // ------------------------------------------------------------- blocage et passage

    @Test
    fun blockedSiteDoesNotResolveAndUpstreamIsNeverAsked() {
        val up = upstream()
        val out = core(up).handle(query("www.pornhub.com", DnsPacket.TYPE_A))
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(out.response!!))
        assertTrue(up.asked.isEmpty())
        assertEquals(Action.BLOCKED, out.event!!.action)
        assertEquals("adult", out.event!!.category)
        assertEquals(DnsFilterEngine.BlockReason.CATEGORY, out.event!!.reason)
        // Tous les types de requête sont bloqués, pas seulement A.
        for (t in listOf(DnsPacket.TYPE_AAAA, DnsPacket.TYPE_HTTPS)) {
            assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(core(up).handle(query("pornhub.com", t)).response!!))
        }
    }

    @Test
    fun allowedSiteIsRelayedUnchanged() {
        val up = upstream()
        val q = query("exemple.fr", DnsPacket.TYPE_A, id = 0x0102)
        val out = core(up).handle(q)
        assertArrayEquals(up.exchange(q), out.response)
        assertEquals(Action.ALLOWED, out.event!!.action)
    }

    @Test
    fun whitelistAndBlacklistAreApplied() {
        val up = upstream()
        val c = core(
            up, FilterPolicyData.SAFE_DEFAULT.copy(whitelistOnly = true),
            listOf(FilterRuleData("exemple.fr", "allow"), FilterRuleData("pub.exemple.fr", "block")),
        )
        assertEquals(DnsPacket.RCODE_OK, DnsPacket.rcode(c.handle(query("exemple.fr", DnsPacket.TYPE_A)).response!!))
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(c.handle(query("pub.exemple.fr", DnsPacket.TYPE_A)).response!!))
        val other = c.handle(query("autre.org", DnsPacket.TYPE_A))
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(other.response!!))
        assertEquals(DnsFilterEngine.BlockReason.WHITELIST_ONLY, other.event!!.reason)
    }

    @Test
    fun upstreamDownMeansNoAnswerSoTheClientRetries() {
        val up = upstream().apply { down = true }
        val out = core(up).handle(query("exemple.fr", DnsPacket.TYPE_A))
        assertNull(out.response)
        assertNull(out.event)
    }

    @Test
    fun answerOfAnotherQueryIsNotRelayed() {
        val up = DnsResolverCore.Upstream { DnsTestSupport.response(query("exemple.fr", DnsPacket.TYPE_A, id = 0x9999), emptyList()) }
        val c = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), up)
        assertNull(c.handle(query("exemple.fr", DnsPacket.TYPE_A, id = 0x0001)).response)
    }

    @Test
    fun oversizedAnswerBecomesATruncatedReply() {
        val big = (1..120).map { Rr(Owner.Question, DnsPacket.TYPE_A, 60, ip4(10, 0, 0, it)) }
        val up = FakeUpstream().apply { zone["gros.example" to DnsPacket.TYPE_A] = big }
        val c = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), up)
        val resp = c.handle(query("gros.example", DnsPacket.TYPE_A)).response!!
        assertTrue(resp.size <= DnsResolverCore.MAX_UDP_PAYLOAD)
        assertTrue(DnsPacket.isTruncated(resp))
    }

    @Test
    fun unreadableQueriesFailClosed() {
        val up = upstream()
        val c = core(up)
        val broken = query("exemple.fr", DnsPacket.TYPE_A).copyOf(16)
        assertEquals(DnsPacket.RCODE_FORMERR, DnsPacket.rcode(c.handle(broken).response!!))
        assertNull("trop court pour répondre", c.handle(ByteArray(4)).response)
        assertNull("une réponse reçue n'est pas une requête", c.handle(DnsTestSupport.response(query("a.fr", 1), emptyList())).response)
        assertTrue("rien d'illisible n'est relayé en amont", up.asked.isEmpty())
    }

    @Test
    fun encryptedResolverLookupIsBlockedWithItsReason() {
        val out = core(upstream()).handle(query("dns.google", DnsPacket.TYPE_A))
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(out.response!!))
        assertEquals(DnsFilterEngine.BlockReason.BYPASS, out.event!!.reason)
        assertEquals(DnsFilterEngine.Decision.Block(null, DnsFilterEngine.BlockReason.BYPASS, silent = true), out.event!!.block)
        assertNotNull(core(upstream()).handle(query("use-application-dns.net", DnsPacket.TYPE_A)).response)
    }

    // ------------------------------------------------------------- LOT 13b (suite)

    @Test
    fun eventCarriesTheBlockDecision() {
        val up = upstream()
        val c = core(up, rules = listOf(FilterRuleData("youtube.com", "block")))
        val adult = c.handle(query("www.pornhub.com", DnsPacket.TYPE_A)).event!!
        assertEquals(DnsFilterEngine.Decision.Block("adult", DnsFilterEngine.BlockReason.CATEGORY), adult.block)
        val video = c.handle(query("rr1---sn.googlevideo.com", DnsPacket.TYPE_A)).event!!
        assertEquals(Action.BLOCKED, video.action)
        assertEquals("la règle du parent qui bloque", "youtube.com", video.block!!.rule)
        assertEquals(DnsFilterEngine.BlockReason.BLACKLIST, video.reason)
        assertNull("pas de décision de blocage pour un site autorisé", c.handle(query("exemple.fr", DnsPacket.TYPE_A)).event!!.block)
        assertNull(c.handle(query("www.google.com", DnsPacket.TYPE_A)).event!!.block)
    }

    @Test
    fun rewriteStillWorksWhenTheTargetItselfIsBlacklisted() {
        // forcesafesearch.google.com, demandé DIRECTEMENT, est bloqué par la règle
        // google.com ; la résolution interne de la cible n'en est pas affectée.
        val up = upstream()
        val c = core(up, rules = listOf(FilterRuleData("google.com", "block"), FilterRuleData("google.fr", "allow")))
        val out = c.handle(query("www.google.fr", DnsPacket.TYPE_A))
        assertArrayEquals(safeGoogle, addresses(out.response).single())
        assertEquals(Action.REWRITTEN, out.event!!.action)
        val direct = c.handle(query("forcesafesearch.google.com", DnsPacket.TYPE_A))
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(direct.response!!))
        assertEquals("google.com", direct.event!!.block!!.rule)
        assertEquals(listOf("forcesafesearch.google.com" to DnsPacket.TYPE_A), up.asked)
    }

    @Test
    fun rewriteWorksInWhitelistOnlyModeAlthoughTheTargetIsNotListed() {
        val up = upstream()
        val c = core(up, FilterPolicyData.SAFE_DEFAULT.copy(whitelistOnly = true), listOf(FilterRuleData("google.fr", "allow")))
        assertArrayEquals(safeGoogle, addresses(c.handle(query("www.google.fr", DnsPacket.TYPE_A)).response).single())
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(c.handle(query("forcesafesearch.google.com", DnsPacket.TYPE_A)).response!!))
    }

    @Test
    fun theAskedNameOfARewrittenHostIsNeverSentUpstream() {
        // Avant : pour un type autre que A/AAAA/HTTPS/SVCB/ANY/CNAME (TXT, MX…), la
        // requête était relayée telle quelle, avec le nom d'origine.
        val up = upstream()
        val c = core(up)
        val types = listOf(
            DnsPacket.TYPE_A, DnsPacket.TYPE_AAAA, DnsPacket.TYPE_HTTPS, DnsPacket.TYPE_SVCB, DnsPacket.TYPE_ANY,
            DnsPacket.TYPE_CNAME, 2 /* NS */, 6 /* SOA */, 15 /* MX */, 16 /* TXT */, 33 /* SRV */, 257 /* CAA */,
        )
        for (host in listOf("www.google.com", "google.de", "www.youtube.com", "youtubei.googleapis.com", "bing.com")) {
            for (t in types) {
                val resp = c.handle(query(host, t)).response
                assertNotNull("$host/$t : toujours une réponse", resp)
                assertEquals("$host/$t", DnsPacket.RCODE_OK, DnsPacket.rcode(resp!!))
            }
        }
        assertTrue(up.asked.toString(), up.asked.all { it.first in DomainLists.REWRITE_TARGETS })
        assertTrue("seuls A et AAAA sont résolus pour la cible", up.asked.all { it.second == DnsPacket.TYPE_A || it.second == DnsPacket.TYPE_AAAA })
    }

    @Test
    fun disabledFilterRelaysGoogleWithoutRewriting() {
        val up = upstream()
        val c = core(up, FilterPolicyData.SAFE_DEFAULT.copy(enabled = false))
        val out = c.handle(query("www.google.com", DnsPacket.TYPE_A))
        assertArrayEquals(realGoogle, addresses(out.response).single())
        assertEquals(listOf("www.google.com" to DnsPacket.TYPE_A), up.asked)
        assertEquals(Action.ALLOWED, out.event!!.action)
    }

    @Test
    fun otherOpcodesGetNotImplementedWithoutAskingUpstream() {
        // Avant : FORMERR (« requête mal formée ») pour une requête bien formée mais
        // d'un autre type d'opération (STATUS, NOTIFY, UPDATE…).
        val up = upstream()
        val c = core(up)
        for (opcode in listOf(1, 2, 4, 5, 15)) {
            val q = query("exemple.fr", DnsPacket.TYPE_A, id = 0x4321).also { it[2] = ((opcode shl 3) or 0x01).toByte() }
            val out = c.handle(q)
            val resp = out.response!!
            assertEquals("opcode $opcode", DnsPacket.RCODE_NOTIMP, DnsPacket.rcode(resp))
            assertEquals(0x4321, DnsPacket.id(resp))
            assertTrue(DnsPacket.isResponse(resp))
            assertEquals("opcode recopié", opcode, DnsPacket.opcode(resp))
            assertNull(out.event)
        }
        assertTrue("rien n'a été demandé en amont", up.asked.isEmpty())
    }

    /** Amont qui répond avec le BON identifiant mais pour un AUTRE nom (réponse usurpée). */
    private fun spoofing(name: String, addr: ByteArray, onAsk: () -> Unit = {}) = DnsResolverCore.Upstream { q ->
        onAsk()
        DnsTestSupport.response(query(name, DnsPacket.parseQuestion(q)!!.qtype, id = DnsPacket.id(q)), listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 60, addr)))
    }

    @Test
    fun spoofedAnswerWithTheRightIdButAnotherNameIsNotRelayed() {
        var asked = 0
        val c = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), spoofing("autre.example", ip4(6, 6, 6, 6)) { asked++ })
        val out = c.handle(query("exemple.fr", DnsPacket.TYPE_A, id = 0x0505))
        assertEquals(1, asked)
        assertNull("réponse usurpée : on ne relaie rien (le client réessaiera)", out.response)
        assertNull(out.event)
    }

    @Test
    fun spoofedAnswerForTheTargetIsIgnored() {
        val evil = ip4(6, 6, 6, 6)
        val c = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), spoofing("www.google.com", evil), clock = { now })
        val resp = c.handle(query("www.google.com", DnsPacket.TYPE_A)).response!!
        assertEquals("jamais l'adresse usurpée : SERVFAIL", DnsPacket.RCODE_SERVFAIL, DnsPacket.rcode(resp))

        // Avec une réponse récente en cache, c'est elle qui sert.
        val up = upstream()
        var spoof = false
        val mixed = DnsResolverCore.Upstream { q -> if (spoof) spoofing("www.google.com", evil).exchange(q) else up.exchange(q) }
        val c2 = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), mixed, clock = { now })
        assertArrayEquals(safeGoogle, addresses(c2.handle(query("www.google.com", DnsPacket.TYPE_A)).response).single())
        spoof = true
        now += (DnsResolverCore.MAX_TTL_S + 1) * 1000
        assertArrayEquals(safeGoogle, addresses(c2.handle(query("www.google.com", DnsPacket.TYPE_A)).response).single())
    }

    @Test
    fun targetAnswerWithAnotherIdIsIgnored() {
        val up = upstream()
        val wrongId = DnsResolverCore.Upstream { q -> up.exchange(q)?.also { it[1] = (it[1] + 1).toByte() } }
        val c = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), wrongId, clock = { now })
        assertEquals(DnsPacket.RCODE_SERVFAIL, DnsPacket.rcode(c.handle(query("www.google.com", DnsPacket.TYPE_A)).response!!))
    }

    @Test
    fun caseRandomisedEchoOfTheQuestionIsAccepted() {
        // Certains résolveurs (« 0x20 ») recopient la question avec une autre casse.
        val c = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), spoofing("ExEmPlE.Fr", ip4(93, 184, 216, 34)))
        val resp = c.handle(query("exemple.fr", DnsPacket.TYPE_A)).response
        assertArrayEquals(ip4(93, 184, 216, 34), addresses(resp).single())
    }

    // ------------------------------------------------------------- LOT 23 : cache des réponses autorisées

    private fun cached(up: FakeUpstream, rules: List<FilterRuleData> = emptyList()): Pair<DnsResolverCore, DnsFilterEngine> {
        val engine = DnsFilterEngine(FilterConfig.of(FilterPolicyData.SAFE_DEFAULT, rules))
        return DnsResolverCore(engine, up, clock = { now }, answers = DnsAnswerCache({ now })) to engine
    }

    @Test
    fun anAllowedAnswerIsServedFromTheCacheWithoutAskingUpstreamAgain() {
        val up = upstream()
        val (c, _) = cached(up)
        val first = c.handle(query("exemple.fr", DnsPacket.TYPE_A, id = 1))
        val second = c.handle(query("exemple.fr", DnsPacket.TYPE_A, id = 2))
        assertEquals(1, up.asked.count { it.first == "exemple.fr" })
        assertEquals(2, DnsPacket.id(second.response!!))
        assertArrayEquals(addresses(first.response).single(), addresses(second.response).single())
        assertEquals("le parent voit toujours la visite (si journal activé)", Action.ALLOWED, second.event!!.action)
    }

    @Test
    fun theFilteringDecisionIsTakenBeforeTheCacheAtEveryQuery() {
        val up = upstream()
        val (c, engine) = cached(up)
        assertNotNull(addresses(c.handle(query("exemple.fr", DnsPacket.TYPE_A)).response).single())
        // Le parent bloque le site : la réponse gardée ne doit JAMAIS le rouvrir.
        engine.update(FilterConfig.of(FilterPolicyData.SAFE_DEFAULT, listOf(FilterRuleData("exemple.fr", "block"))))
        val out = c.handle(query("exemple.fr", DnsPacket.TYPE_A))
        assertEquals(DnsPacket.RCODE_NXDOMAIN, DnsPacket.rcode(out.response!!))
        assertEquals(Action.BLOCKED, out.event!!.action)
    }

    @Test
    fun whenUpstreamIsDownARecentlyExpiredAnswerIsServedRatherThanNothing() {
        val up = upstream()
        val (c, _) = cached(up)
        c.handle(query("exemple.fr", DnsPacket.TYPE_A))
        now += 10 * 60_000L                                   // expirée (60 s), mais récente
        up.down = true
        val resp = c.handle(query("exemple.fr", DnsPacket.TYPE_A)).response!!
        assertEquals(DnsAnswerCache.STALE_TTL_S, DnsPacket.parseAnswers(resp)!!.records.single().ttl)
        assertNull("jamais vue : rien", c.handle(query("inconnu.fr", DnsPacket.TYPE_A)).response)
    }

    @Test
    fun relayedAnswersNeverAnnounceMoreThanFiveMinutes() {
        // Android garde une réponse aussi longtemps qu'elle le dit : une durée d'une journée
        // laissait un site que le parent vient de bloquer s'ouvrir encore pendant des heures.
        val up = upstream()
        up.zone["long.fr" to DnsPacket.TYPE_A] = listOf(Rr(Owner.Question, DnsPacket.TYPE_A, 86_400, ip4(1, 2, 3, 4)))
        val resp = core(up).handle(query("long.fr", DnsPacket.TYPE_A)).response!!
        assertEquals(DnsResolverCore.MAX_TTL_S, DnsPacket.parseAnswers(resp)!!.records.single().ttl)
        val short = core(up).handle(query("exemple.fr", DnsPacket.TYPE_A)).response!!
        assertEquals("une durée courte est gardée telle quelle", 60L, DnsPacket.parseAnswers(short)!!.records.single().ttl)
    }

    @Test
    fun anUnreachableIpv6TargetGivesNoDataSoTheSafeIpv4StillWorks() {
        // S08.5 (Android 15) : google.com refusé d'un coup quand seule la requête AAAA de la
        // cible sécurisée échouait — le résolveur d'Android abandonnait alors aussi l'IPv4.
        val up = upstream()
        val traces = ArrayList<String>()
        val flaky = DnsResolverCore.Upstream { q -> if (DnsPacket.parseQuestion(q)!!.qtype == DnsPacket.TYPE_AAAA) null else up.exchange(q) }
        val c = DnsResolverCore(DnsFilterEngine(FilterConfig.EMPTY), flaky, clock = { now }, trace = { traces.add(it) })
        val v6 = c.handle(query("www.google.com", DnsPacket.TYPE_AAAA)).response!!
        assertEquals(DnsPacket.RCODE_OK, DnsPacket.rcode(v6))
        assertEquals("aucune adresse, et surtout pas l'adresse non filtrée", 0, DnsPacket.parseAnswers(v6)!!.records.size)
        assertArrayEquals(safeGoogle, addresses(c.handle(query("www.google.com", DnsPacket.TYPE_A)).response).single())
        assertEquals(listOf("cible de réécriture forcesafesearch.google.com (type 28) introuvable en amont"), traces)
        assertTrue("jamais le nom demandé dans le journal", traces.none { it.contains("www.google.com") })
    }
}
