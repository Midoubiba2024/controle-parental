package fr.controleparental.child.filter

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * LOT 13b — Cœur du résolveur local, PUR (aucune dépendance Android, testé en
 * JVM : DnsResolverCoreTest). Pour UNE requête DNS reçue du tunnel, produit la
 * réponse à renvoyer et, s'il y a lieu, l'événement à journaliser.
 *
 * Recherche sécurisée / YouTube restreint : pour un hôte réécrit, on RÉSOUT la
 * cible auprès du résolveur amont, pour le même type (A ou AAAA), et on renvoie
 * une réponse COMPLÈTE (les adresses de la version sécurisée, sous le nom
 * demandé). Un CNAME seul, sans adresse, rendait le site injoignable.
 *   * la cible est résolue SANS repasser par le moteur de décision : bloquer
 *     google.com (ou ne pas l'autoriser) n'empêche pas www.google.fr, autorisé,
 *     de répondre en recherche sécurisée ;
 *   * le nom d'origine n'est JAMAIS transmis en amont : tout type autre que A/AAAA
 *     (HTTPS/SVCB 64/65, ANY, CNAME, TXT, MX…) reçoit « pas de donnée » — HTTPS et
 *     SVCB donneraient au navigateur les adresses du service NON filtré ;
 *   * durée de vie bornée ([MAX_TTL_S]) : un changement de réglage s'applique vite ;
 *   * cible injoignable : SERVFAIL (le client réessaie) — on ne retombe JAMAIS sur
 *     l'adresse non filtrée.
 *
 * Réponses amont : n'est servie qu'une réponse qui porte le même identifiant ET la
 * même question (nom, type, classe) que la requête envoyée ; toute autre (usurpée,
 * ou destinée à une autre requête) est ignorée. Une requête d'un autre type
 * d'opération que la requête standard reçoit NOTIMP, sans rien demander en amont.
 */
class DnsResolverCore(
    private val engine: DnsFilterEngine,
    private val upstream: Upstream,
    private val clock: () -> Long = System::currentTimeMillis,
    private val maxPayload: Int = MAX_UDP_PAYLOAD,
    /**
     * LOT 23 — Cache des réponses AUTORISÉES (null : aucun). Consulté APRÈS la décision
     * de filtrage, jamais à sa place ; resservi aussi, expiré depuis peu, quand l'amont
     * ne répond pas.
     */
    private val answers: DnsAnswerCache? = null,
    /**
     * LOT 23 — Journal technique (logcat) des échecs de résolution d'une CIBLE de
     * réécriture : nom fixe et technique (forcesafesearch.google.com…), jamais le nom
     * demandé par l'enfant.
     */
    private val trace: (String) -> Unit = {},
) {

    /** Échange avec le résolveur amont : renvoie la réponse brute, ou null (échec/délai). */
    fun interface Upstream { fun exchange(query: ByteArray): ByteArray? }

    /** [response] null = ne rien répondre (le client réessaiera). */
    class Outcome(val response: ByteArray?, val event: Event?)

    class Event(
        val host: String,
        val action: Action,
        val category: String? = null,
        val reason: DnsFilterEngine.BlockReason? = null,
        /** Décision de blocage complète (règle, silencieux…) ; non nulle pour [Action.BLOCKED]. */
        val block: DnsFilterEngine.Decision.Block? = null,
    )

    enum class Action(val wire: String) { ALLOWED("allowed"), BLOCKED("blocked"), REWRITTEN("rewritten") }

    private class Cached(val rdatas: List<ByteArray>, val ttlS: Long, val storedAt: Long)

    private val cache = ConcurrentHashMap<String, Cached>()
    private val nextId = AtomicInteger((System.nanoTime() and 0xFFFF).toInt())

    fun handle(query: ByteArray): Outcome {
        if (query.size < 12 || DnsPacket.isResponse(query)) return Outcome(null, null)
        if (DnsPacket.opcode(query) != 0) return Outcome(DnsPacket.buildNotImp(query), null)
        val q = DnsPacket.parseQuestion(query) ?: return Outcome(DnsPacket.buildFormErr(query), null)

        return when (val d = engine.decide(q.name)) {
            is DnsFilterEngine.Decision.Allow -> forward(query, q)
            is DnsFilterEngine.Decision.Block ->
                Outcome(DnsPacket.buildNxDomain(query, q), Event(q.name, Action.BLOCKED, d.category, d.reason, d))
            is DnsFilterEngine.Decision.Rewrite -> rewrite(query, q, d.target)
        }
    }

    private fun forward(query: ByteArray, q: DnsPacket.Question): Outcome {
        val event = Event(q.name, Action.ALLOWED)
        answers?.get(query, q)?.let { return Outcome(fit(it, query, q), event) }
        val resp = upstream.exchange(query)
        // Réponse d'une autre requête, usurpée, ou pas une réponse : on ne la relaie pas.
        if (resp == null || !matches(query, resp)) {
            // Amont muet : une réponse expirée depuis peu plutôt qu'un site injoignable.
            answers?.stale(query, q)?.let { return Outcome(fit(it, query, q), event) }
            return Outcome(null, null)
        }
        answers?.put(q, resp)
        // Durée de vie plafonnée (Android garde la réponse aussi longtemps qu'elle le dit) :
        // un site que le parent vient de bloquer cesse vite de s'ouvrir.
        val capped = DnsPacket.rewriteTtls(resp) { minOf(it, MAX_TTL_S) } ?: resp
        return Outcome(fit(capped, query, q), event)
    }

    private fun fit(resp: ByteArray, query: ByteArray, q: DnsPacket.Question): ByteArray =
        if (resp.size > maxPayload) DnsPacket.buildTruncated(query, q) else resp

    private fun rewrite(query: ByteArray, q: DnsPacket.Question, target: String): Outcome {
        if (q.qtype != DnsPacket.TYPE_A && q.qtype != DnsPacket.TYPE_AAAA) {
            return Outcome(DnsPacket.buildNoData(query, q), null)
        }
        val addrs = resolveTarget(target, q.qtype)
        if (addrs == null) {
            trace("cible de réécriture $target (type ${q.qtype}) introuvable en amont")
            // LOT 23 (S08.5, Android 15) : le résolveur d'Android interroge A et AAAA en
            // parallèle et peut abandonner TOUT le nom dès que l'une échoue. Faute d'adresse
            // IPv6 de la version sécurisée, « pas d'adresse IPv6 » (jamais l'adresse non
            // filtrée) : l'IPv4 sécurisée suffit. Pour A, SERVFAIL : le client réessaiera.
            return if (q.qtype == DnsPacket.TYPE_AAAA) Outcome(DnsPacket.buildNoData(query, q), null)
            else Outcome(DnsPacket.buildServFail(query, q), null)
        }
        val event = Event(q.name, Action.REWRITTEN)
        if (addrs.rdatas.isEmpty()) {
            // Anormal pour A seulement (une cible sans IPv6 est banale) : on le dit.
            if (q.qtype == DnsPacket.TYPE_A) trace("cible de réécriture $target (type A) sans adresse en amont : pas de donnée")
            return Outcome(DnsPacket.buildNoData(query, q), event)
        }
        return Outcome(DnsPacket.buildAddressAnswer(query, q, addrs.rdatas, addrs.ttlS), event)
    }

    /** Adresses de la cible : cache borné, sinon résolution amont ; repli sur une valeur récente si l'amont échoue. */
    private fun resolveTarget(target: String, qtype: Int): Cached? {
        val key = "$qtype/$target"
        val now = clock()
        val hit = cache[key]
        if (hit != null && now - hit.storedAt in 0 until hit.ttlS * 1000) return hit

        val fresh = DnsPacket.buildQuery(nextId.incrementAndGet(), target, qtype)?.let { tq ->
            upstream.exchange(tq)?.takeIf { matches(tq, it) }?.let { DnsPacket.extractAddresses(it, qtype) }
        }
        if (fresh != null) {
            val entry = Cached(fresh.rdatas, fresh.ttlSeconds.coerceIn(MIN_TTL_S, MAX_TTL_S), now)
            cache[key] = entry
            return entry
        }
        // Amont en panne : une réponse d'il y a moins d'une heure vaut mieux qu'un moteur injoignable.
        return hit?.takeIf { now - it.storedAt in 0 until STALE_MS }
    }

    companion object {
        /** [resp] est bien LA réponse à [query] : même identifiant, même question. */
        fun matches(query: ByteArray, resp: ByteArray): Boolean =
            DnsPacket.isResponse(resp) && DnsPacket.id(resp) == DnsPacket.id(query) && DnsPacket.sameQuestion(query, resp)

        /** Durée de vie maximale annoncée pour une réécriture ou une réponse relayée (5 min). */
        const val MAX_TTL_S = 300L
        const val MIN_TTL_S = 30L
        private const val STALE_MS = 60 * 60_000L
        /** Charge UDP maximale réinjectable dans le tunnel (MTU 1500 − en-têtes IPv6 + UDP). */
        const val MAX_UDP_PAYLOAD = 1500 - 48
    }
}
