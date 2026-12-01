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
 *   * durée de vie bornée ([MAX_TTL_S]) : un changement de réglage s'applique vite ;
 *   * types HTTPS/SVCB (64/65) et ANY : « pas de donnée » — ces enregistrements
 *     donneraient au navigateur les adresses du service NON filtré ;
 *   * cible injoignable : SERVFAIL (le client réessaie) — on ne retombe JAMAIS sur
 *     l'adresse non filtrée.
 */
class DnsResolverCore(
    private val engine: DnsFilterEngine,
    private val upstream: Upstream,
    private val clock: () -> Long = System::currentTimeMillis,
    private val maxPayload: Int = MAX_UDP_PAYLOAD,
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
    )

    enum class Action(val wire: String) { ALLOWED("allowed"), BLOCKED("blocked"), REWRITTEN("rewritten") }

    private class Cached(val rdatas: List<ByteArray>, val ttlS: Long, val storedAt: Long)

    private val cache = ConcurrentHashMap<String, Cached>()
    private val nextId = AtomicInteger((System.nanoTime() and 0xFFFF).toInt())

    fun handle(query: ByteArray): Outcome {
        if (query.size < 12 || DnsPacket.isResponse(query)) return Outcome(null, null)
        val q = DnsPacket.parseQuestion(query) ?: return Outcome(DnsPacket.buildFormErr(query), null)

        return when (val d = engine.decide(q.name)) {
            is DnsFilterEngine.Decision.Allow -> forward(query, q)
            is DnsFilterEngine.Decision.Block ->
                Outcome(DnsPacket.buildNxDomain(query, q), Event(q.name, Action.BLOCKED, d.category, d.reason))
            is DnsFilterEngine.Decision.Rewrite -> rewrite(query, q, d.target)
        }
    }

    private fun forward(query: ByteArray, q: DnsPacket.Question): Outcome {
        val resp = upstream.exchange(query) ?: return Outcome(null, null)
        // Réponse d'une autre requête, ou pas une réponse : on ne la relaie pas.
        if (!DnsPacket.isResponse(resp) || DnsPacket.id(resp) != DnsPacket.id(query)) return Outcome(null, null)
        val fitted = if (resp.size > maxPayload) DnsPacket.buildTruncated(query, q) else resp
        return Outcome(fitted, Event(q.name, Action.ALLOWED))
    }

    private fun rewrite(query: ByteArray, q: DnsPacket.Question, target: String): Outcome {
        when (q.qtype) {
            DnsPacket.TYPE_A, DnsPacket.TYPE_AAAA -> Unit
            DnsPacket.TYPE_HTTPS, DnsPacket.TYPE_SVCB, DnsPacket.TYPE_ANY, DnsPacket.TYPE_CNAME ->
                return Outcome(DnsPacket.buildNoData(query, q), null)
            else -> return forward(query, q).let { Outcome(it.response, null) }
        }
        val addrs = resolveTarget(target, q.qtype)
            ?: return Outcome(DnsPacket.buildServFail(query, q), null)
        val event = Event(q.name, Action.REWRITTEN)
        if (addrs.rdatas.isEmpty()) return Outcome(DnsPacket.buildNoData(query, q), event)
        return Outcome(DnsPacket.buildAddressAnswer(query, q, addrs.rdatas, addrs.ttlS), event)
    }

    /** Adresses de la cible : cache borné, sinon résolution amont ; repli sur une valeur récente si l'amont échoue. */
    private fun resolveTarget(target: String, qtype: Int): Cached? {
        val key = "$qtype/$target"
        val now = clock()
        val hit = cache[key]
        if (hit != null && now - hit.storedAt in 0 until hit.ttlS * 1000) return hit

        val fresh = DnsPacket.buildQuery(nextId.incrementAndGet(), target, qtype)
            ?.let { upstream.exchange(it) }
            ?.let { DnsPacket.extractAddresses(it, qtype) }
        if (fresh != null) {
            val entry = Cached(fresh.rdatas, fresh.ttlSeconds.coerceIn(MIN_TTL_S, MAX_TTL_S), now)
            cache[key] = entry
            return entry
        }
        // Amont en panne : une réponse d'il y a moins d'une heure vaut mieux qu'un moteur injoignable.
        return hit?.takeIf { now - it.storedAt in 0 until STALE_MS }
    }

    companion object {
        /** Durée de vie maximale annoncée pour une réécriture (5 min). */
        const val MAX_TTL_S = 300L
        const val MIN_TTL_S = 30L
        private const val STALE_MS = 60 * 60_000L
        /** Charge UDP maximale réinjectable dans le tunnel (MTU 1500 − en-têtes IPv6 + UDP). */
        const val MAX_UDP_PAYLOAD = 1500 - 48
    }
}
