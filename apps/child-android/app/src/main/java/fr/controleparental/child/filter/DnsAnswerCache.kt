package fr.controleparental.child.filter

/**
 * LOT 23 — Cache des réponses AUTORISÉES, PUR (aucune dépendance Android, testé en
 * JVM : DnsAnswerCacheTest).
 *
 * Il ne remplace JAMAIS la décision de filtrage : DnsResolverCore décide d'abord
 * (bloquer, réécrire, autoriser) à CHAQUE requête, et ne consulte ce cache que pour
 * une requête autorisée. Un changement de règle s'applique donc tout de suite ; le
 * cache ne fait qu'éviter un aller-retour vers l'amont.
 *
 *   * seules les réponses « NOERROR » complètes, non tronquées, avec au moins une
 *     réponse, sont gardées ; jamais une erreur ni un « n'existe pas » ;
 *   * durée de vie = la plus petite de la réponse, plafonnée à [maxTtlS] (5 min) ;
 *     resservie avec la durée qui RESTE, l'identifiant et la question de la requête ;
 *   * [stale] : quand l'amont ne répond pas, une réponse expirée depuis moins de
 *     [staleMs] est resservie avec une durée courte ([STALE_TTL_S]) — RFC 8767 : mieux
 *     vaut une adresse d'il y a peu qu'un site injoignable ;
 *   * borné à [maxEntries] (les plus anciennes sortent d'abord) ; vidé à chaque
 *     changement de réseau (une adresse de CDN dépend du réseau).
 *
 * Ne contient que ce que le résolveur a déjà vu passer pour l'appareil ; reste en
 * mémoire, jamais écrit ni envoyé.
 */
class DnsAnswerCache(
    private val clock: () -> Long,
    private val maxEntries: Int = 1_024,
    private val maxTtlS: Long = MAX_TTL_S,
    private val staleMs: Long = STALE_MS,
) {
    private class Entry(val response: ByteArray, val questionEnd: Int, val ttlS: Long, val storedAt: Long)

    private val entries = object : LinkedHashMap<String, Entry>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Entry>?): Boolean = size > maxEntries
    }

    private fun key(q: DnsPacket.Question) = "${q.qtype}/${q.qclass}/${q.name}"

    /** Garde [response] (réponse amont à la question [q]) si elle s'y prête. */
    @Synchronized
    fun put(q: DnsPacket.Question, response: ByteArray) {
        if (!DnsPacket.isResponse(response) || DnsPacket.isTruncated(response)) return
        if (DnsPacket.rcode(response) != DnsPacket.RCODE_OK) return
        val ttl = DnsPacket.minAnswerTtl(response) ?: return
        if (ttl <= 0) return
        val rq = DnsPacket.parseQuestion(response) ?: return
        if (rq.questionEnd != q.questionEnd) return
        entries[key(q)] = Entry(response.copyOf(), rq.questionEnd, ttl.coerceAtMost(maxTtlS), clock())
    }

    /** Réponse encore valable pour [query], ou null. */
    @Synchronized
    fun get(query: ByteArray, q: DnsPacket.Question): ByteArray? {
        val e = entries[key(q)] ?: return null
        val age = clock() - e.storedAt
        if (age < 0) { entries.remove(key(q)); return null }      // horloge revenue en arrière : on oublie
        val left = e.ttlS - age / 1_000
        if (left <= 0) return null
        return serve(e, query, q) { minOf(it, left) }
    }

    /** Réponse EXPIRÉE depuis peu, à n'utiliser que si l'amont ne répond pas. */
    @Synchronized
    fun stale(query: ByteArray, q: DnsPacket.Question): ByteArray? {
        val e = entries[key(q)] ?: return null
        val age = clock() - e.storedAt
        if (age < 0 || age >= e.ttlS * 1_000 + staleMs) return null
        return serve(e, query, q) { STALE_TTL_S }
    }

    @Synchronized fun clear() = entries.clear()

    @Synchronized fun size(): Int = entries.size

    private fun serve(e: Entry, query: ByteArray, q: DnsPacket.Question, ttl: (Long) -> Long): ByteArray? {
        if (q.questionEnd != e.questionEnd || query.size < q.questionEnd) return null
        val out = DnsPacket.rewriteTtls(e.response, ttl) ?: return null
        // Identifiant ET question (casse comprise) de la requête : le client y retrouve SA question.
        System.arraycopy(query, 0, out, 0, 2)
        System.arraycopy(query, 12, out, 12, q.questionEnd - 12)
        return out
    }

    companion object {
        /** Plafond de durée de vie d'une réponse gardée : une règle changée s'applique vite. */
        const val MAX_TTL_S = 300L
        /** Une réponse expirée reste resservable pendant 1 h si l'amont est en panne. */
        const val STALE_MS = 60 * 60_000L
        /** Durée annoncée pour une réponse resservie après expiration. */
        const val STALE_TTL_S = 30L
    }
}
