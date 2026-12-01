package fr.controleparental.child.filter

/** Fabrique de messages DNS pour les tests (réponses amont avec compression de noms). */
internal object DnsTestSupport {

    fun query(name: String, qtype: Int, id: Int = 0x1234): ByteArray = DnsPacket.buildQuery(id, name, qtype)!!

    class Rr(val owner: Owner, val type: Int, val ttl: Long, val rdata: ByteArray)

    sealed interface Owner {
        /** Pointeur de compression vers le nom de la question (offset 12). */
        data object Question : Owner
        /** Pointeur vers un offset arbitraire du message. */
        data class Pointer(val offset: Int) : Owner
        /** Nom écrit en toutes lettres. */
        data class Name(val name: String) : Owner
    }

    /** Réponse à [query] contenant [answers], dans l'ordre. */
    fun response(query: ByteArray, answers: List<Rr>, rcode: Int = 0, truncated: Boolean = false): ByteArray {
        val q = DnsPacket.parseQuestion(query)!!
        val out = ArrayList<Byte>()
        query.copyOf(q.questionEnd).forEach { out.add(it) }
        out[2] = (0x81 or (if (truncated) 0x02 else 0)).toByte()
        out[3] = (0x80 or rcode).toByte()
        out[6] = (answers.size ushr 8).toByte(); out[7] = answers.size.toByte()
        for (a in answers) {
            when (val o = a.owner) {
                Owner.Question -> { out.add(0xC0.toByte()); out.add(12) }
                is Owner.Pointer -> { out.add((0xC0 or (o.offset ushr 8)).toByte()); out.add(o.offset.toByte()) }
                is Owner.Name -> DnsPacket.encodeName(o.name)!!.forEach { out.add(it) }
            }
            out.add((a.type ushr 8).toByte()); out.add(a.type.toByte())
            out.add(0); out.add(1)
            for (shift in intArrayOf(24, 16, 8, 0)) out.add((a.ttl ushr shift).toByte())
            out.add((a.rdata.size ushr 8).toByte()); out.add(a.rdata.size.toByte())
            a.rdata.forEach { out.add(it) }
        }
        return out.toByteArray()
    }

    fun ip4(a: Int, b: Int, c: Int, d: Int): ByteArray = byteArrayOf(a.toByte(), b.toByte(), c.toByte(), d.toByte())
    fun ip6(last: Int): ByteArray = ByteArray(16).also { it[0] = 0x20; it[1] = 0x01; it[15] = last.toByte() }

    /** Résolveur amont factice : répond d'après une table (nom, type) → enregistrements. */
    class FakeUpstream : DnsResolverCore.Upstream {
        val asked = ArrayList<Pair<String, Int>>()
        val zone = HashMap<Pair<String, Int>, List<Rr>>()
        var down = false
        var rcode = 0

        override fun exchange(query: ByteArray): ByteArray? {
            val q = DnsPacket.parseQuestion(query) ?: return null
            asked.add(q.name to q.qtype)
            if (down) return null
            return response(query, zone[q.name to q.qtype].orEmpty(), rcode)
        }
    }
}
