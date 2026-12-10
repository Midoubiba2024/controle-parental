package fr.controleparental.child.filter

/**
 * LOT 4 / 13b — Lecture et construction de messages DNS, PURES (aucune dépendance
 * Android, testées en JVM : DnsPacketTest).
 *
 * LIGNE ROUGE : on ne lit que l'EN-TÊTE et la QUESTION d'une requête (le nom
 * demandé) et, pour la recherche sécurisée, les ADRESSES d'une réponse amont. Jamais
 * de contenu applicatif.
 *
 * Tout message illisible échoue FERMÉ (réponse d'erreur), jamais ouvert : une
 * requête que le filtre ne sait pas lire n'est pas relayée telle quelle.
 */
object DnsPacket {

    const val TYPE_A = 1
    const val TYPE_NS = 2
    const val TYPE_CNAME = 5
    const val TYPE_AAAA = 28
    const val TYPE_SVCB = 64
    const val TYPE_HTTPS = 65
    const val TYPE_ANY = 255
    /** Pseudo-enregistrement EDNS : son champ « durée de vie » porte des drapeaux, jamais une durée. */
    const val TYPE_OPT = 41
    const val CLASS_IN = 1

    const val RCODE_OK = 0
    const val RCODE_FORMERR = 1
    const val RCODE_SERVFAIL = 2
    const val RCODE_NXDOMAIN = 3
    const val RCODE_NOTIMP = 4

    private const val HEADER = 12
    private const val MAX_NAME = 253
    private const val MAX_POINTER_JUMPS = 64

    /** Question d'une requête. [name] est en minuscules, sans point final. */
    data class Question(val name: String, val qtype: Int, val qclass: Int, val questionEnd: Int)

    /** Enregistrement d'une réponse. [rdata] est une copie brute (non décompressée). */
    class Record(val name: String, val type: Int, val rclass: Int, val ttl: Long, val rdata: ByteArray)

    /** Section « réponse » lue. [complete] est faux si le message s'arrête avant la fin annoncée. */
    class Answers(val records: List<Record>, val complete: Boolean)

    /** Adresses extraites d'une réponse amont, pour un type donné (A ou AAAA). */
    class Addresses(val rdatas: List<ByteArray>, val ttlSeconds: Long)

    fun isResponse(dns: ByteArray): Boolean = dns.size >= HEADER && (dns[2].toInt() and 0x80) != 0
    fun isTruncated(dns: ByteArray): Boolean = dns.size >= HEADER && (dns[2].toInt() and 0x02) != 0
    fun rcode(dns: ByteArray): Int = if (dns.size >= HEADER) dns[3].toInt() and 0x0F else -1
    fun id(dns: ByteArray): Int = if (dns.size >= 2) u16(dns, 0) else -1
    /** Type d'opération (0 = requête standard). -1 si l'en-tête est incomplet. */
    fun opcode(dns: ByteArray): Int = if (dns.size >= HEADER) (dns[2].toInt() ushr 3) and 0x0F else -1

    /**
     * Vrai si [response] porte LA MÊME question que [query] : même nom (insensible à
     * la casse, comparé étiquette par étiquette sur le fil), même type, même classe.
     * Une réponse qui ne répond pas à notre question (usurpée, ou destinée à une
     * autre requête de même identifiant) ne doit jamais être servie.
     */
    fun sameQuestion(query: ByteArray, response: ByteArray): Boolean {
        val a = parseQuestion(query) ?: return false
        val b = parseQuestion(response) ?: return false
        if (a.qtype != b.qtype || a.qclass != b.qclass || a.questionEnd != b.questionEnd) return false
        // Les octets de longueur (≤ 63) ne sont jamais touchés par la mise en minuscules.
        for (i in HEADER until a.questionEnd - 4) {
            if (lower(query[i].toInt() and 0xFF) != lower(response[i].toInt() and 0xFF)) return false
        }
        return true
    }

    /**
     * Lit LA question d'une requête. Null si le message est illisible : en-tête
     * trop court, pas exactement une question, opcode autre que « requête
     * standard », nom compressé, étiquette ou nom trop long, message tronqué.
     */
    fun parseQuestion(dns: ByteArray): Question? {
        if (dns.size < HEADER) return null
        if ((dns[2].toInt() and 0x78) != 0) return null          // opcode ≠ QUERY
        if (u16(dns, 4) != 1) return null                        // exactement une question
        var i = HEADER
        val sb = StringBuilder()
        while (true) {
            if (i >= dns.size) return null
            val len = dns[i].toInt() and 0xFF
            if (len == 0) { i += 1; break }
            if (len and 0xC0 != 0) return null                   // compression interdite en question
            if (i + 1 + len > dns.size) return null
            if (sb.isNotEmpty()) sb.append('.')
            for (j in 0 until len) sb.append(lower(dns[i + 1 + j].toInt() and 0xFF))
            if (sb.length > MAX_NAME) return null
            i += 1 + len
        }
        if (i + 4 > dns.size) return null
        return Question(sb.toString(), u16(dns, i), u16(dns, i + 2), i + 4)
    }

    /**
     * Lit un nom à [offset], en suivant les pointeurs de compression (RFC 1035
     * §4.1.4). Renvoie le nom (minuscules) et la position qui SUIT le nom dans le
     * flux d'origine. Null si le nom est illisible, boucle ou sort du message.
     */
    fun readName(dns: ByteArray, offset: Int): Pair<String, Int>? {
        var i = offset
        var next = -1
        var jumps = 0
        val sb = StringBuilder()
        while (true) {
            if (i < 0 || i >= dns.size) return null
            val len = dns[i].toInt() and 0xFF
            if (len == 0) { if (next < 0) next = i + 1; break }
            when (len and 0xC0) {
                0xC0 -> {
                    if (i + 1 >= dns.size) return null
                    val target = ((len and 0x3F) shl 8) or (dns[i + 1].toInt() and 0xFF)
                    if (next < 0) next = i + 2
                    if (++jumps > MAX_POINTER_JUMPS || target >= i) return null   // jamais vers l'avant
                    i = target
                }
                0x00 -> {
                    if (i + 1 + len > dns.size) return null
                    if (sb.isNotEmpty()) sb.append('.')
                    for (j in 0 until len) sb.append(lower(dns[i + 1 + j].toInt() and 0xFF))
                    if (sb.length > MAX_NAME) return null
                    i += 1 + len
                }
                else -> return null                              // 0x40 / 0x80 : réservés
            }
        }
        return sb.toString() to next
    }

    /**
     * Lit la section « réponse » d'un message. Null si l'en-tête ou la question
     * sont illisibles. Un message coupé en cours de route renvoie ce qui a pu être
     * lu, avec [Answers.complete] à faux.
     */
    fun parseAnswers(dns: ByteArray): Answers? {
        if (dns.size < HEADER) return null
        var i = HEADER
        repeat(u16(dns, 4)) {
            val n = readName(dns, i) ?: return null
            i = n.second + 4
            if (i > dns.size) return null
        }
        val count = u16(dns, 6)
        val out = ArrayList<Record>(count)
        repeat(count) {
            val n = readName(dns, i) ?: return Answers(out, false)
            val h = n.second
            if (h + 10 > dns.size) return Answers(out, false)
            val rdLen = u16(dns, h + 8)
            val end = h + 10 + rdLen
            if (end > dns.size) return Answers(out, false)
            val ttl = ((u16(dns, h + 4).toLong() shl 16) or u16(dns, h + 6).toLong()) and 0xFFFFFFFFL
            out.add(Record(n.first, u16(dns, h), u16(dns, h + 2), ttl, dns.copyOfRange(h + 10, end)))
            i = end
        }
        return Answers(out, true)
    }

    /**
     * Adresses de type [qtype] (A ou AAAA) contenues dans une réponse amont.
     * Null si la réponse est inexploitable (erreur, tronquée, illisible) ; liste
     * vide si le nom existe mais n'a pas d'adresse de ce type.
     */
    fun extractAddresses(response: ByteArray, qtype: Int): Addresses? {
        if (!isResponse(response) || isTruncated(response) || rcode(response) != RCODE_OK) return null
        val answers = parseAnswers(response) ?: return null
        if (!answers.complete) return null
        val size = if (qtype == TYPE_AAAA) 16 else 4
        val hits = answers.records.filter { it.type == qtype && it.rclass == CLASS_IN && it.rdata.size == size }
        val ttl = hits.minOfOrNull { it.ttl } ?: 0L
        return Addresses(hits.map { it.rdata }, ttl)
    }

    /** Requête standard récursive (une question) — sert à résoudre la cible d'une réécriture. */
    fun buildQuery(id: Int, name: String, qtype: Int): ByteArray? {
        val qname = encodeName(name) ?: return null
        val out = ByteArray(HEADER + qname.size + 4)
        setU16(out, 0, id and 0xFFFF)
        out[2] = 0x01                                            // RD
        setU16(out, 4, 1)
        System.arraycopy(qname, 0, out, HEADER, qname.size)
        setU16(out, HEADER + qname.size, qtype)
        setU16(out, HEADER + qname.size + 2, CLASS_IN)
        return out
    }

    /** NXDOMAIN : le nom « n'existe pas » (site bloqué). */
    fun buildNxDomain(query: ByteArray, q: Question): ByteArray = reply(query, q, RCODE_NXDOMAIN, 0)

    /** « Pas de donnée » : le nom existe, mais rien pour ce type (NOERROR, 0 réponse). */
    fun buildNoData(query: ByteArray, q: Question): ByteArray = reply(query, q, RCODE_OK, 0)

    /** SERVFAIL : on n'a pas pu répondre maintenant (le client réessaiera). */
    fun buildServFail(query: ByteArray, q: Question): ByteArray = reply(query, q, RCODE_SERVFAIL, 0)

    /** Réponse tronquée (TC=1, aucune donnée) : la vraie réponse ne tient pas dans le tunnel. */
    fun buildTruncated(query: ByteArray, q: Question): ByteArray =
        reply(query, q, RCODE_OK, 0).also { it[2] = (it[2].toInt() or 0x02).toByte() }

    /** FORMERR pour une requête illisible (en-tête seul). Null si même l'en-tête manque. */
    fun buildFormErr(query: ByteArray): ByteArray? = headerOnly(query, RCODE_FORMERR)

    /**
     * NOTIMP pour une requête d'un autre type d'opération que la requête standard
     * (STATUS, NOTIFY, UPDATE…) : en-tête seul, opcode recopié. Null si l'en-tête manque.
     */
    fun buildNotImp(query: ByteArray): ByteArray? = headerOnly(query, RCODE_NOTIMP)

    /** Réponse réduite à l'en-tête : QR=1, RA=1, opcode et RD recopiés, compteurs à zéro. */
    private fun headerOnly(query: ByteArray, rcode: Int): ByteArray? {
        if (query.size < HEADER) return null
        val out = query.copyOf(HEADER)
        out[2] = ((query[2].toInt() and 0x79) or 0x80).toByte()
        out[3] = (0x80 or rcode).toByte()
        setU16(out, 4, 0); setU16(out, 6, 0); setU16(out, 8, 0); setU16(out, 10, 0)
        return out
    }

    /**
     * Réponse d'ADRESSES pour le nom demandé : un enregistrement de type
     * [Question.qtype] par élément de [rdatas], au nom de la question (pointeur de
     * compression vers l'offset 12), avec une durée de vie [ttlSeconds].
     *
     * C'est la réponse d'une réécriture « recherche sécurisée » : le client reçoit
     * directement les adresses de la version sécurisée, sous le nom qu'il a demandé
     * (réponse complète, sans CNAME à suivre).
     */
    fun buildAddressAnswer(query: ByteArray, q: Question, rdatas: List<ByteArray>, ttlSeconds: Long): ByteArray {
        val head = reply(query, q, RCODE_OK, rdatas.size)
        val out = ByteArray(head.size + rdatas.sumOf { 12 + it.size })
        System.arraycopy(head, 0, out, 0, head.size)
        var i = head.size
        val ttl = ttlSeconds.coerceIn(0L, 0x7FFFFFFFL)
        for (rd in rdatas) {
            out[i] = 0xC0.toByte(); out[i + 1] = HEADER.toByte()
            setU16(out, i + 2, q.qtype)
            setU16(out, i + 4, CLASS_IN)
            setU16(out, i + 6, (ttl ushr 16).toInt() and 0xFFFF)
            setU16(out, i + 8, ttl.toInt() and 0xFFFF)
            setU16(out, i + 10, rd.size)
            System.arraycopy(rd, 0, out, i + 12, rd.size)
            i += 12 + rd.size
        }
        return out
    }

    /**
     * LOT 23 — Plus petite durée de vie (secondes) des enregistrements de la section
     * « réponse ». Null si le message est illisible, incomplet ou sans réponse.
     */
    fun minAnswerTtl(response: ByteArray): Long? {
        val answers = parseAnswers(response) ?: return null
        if (!answers.complete) return null
        return answers.records.filter { it.type != TYPE_OPT }.minOfOrNull { it.ttl }
    }

    /**
     * LOT 23 — Copie de [response] où la durée de vie de CHAQUE enregistrement (réponse,
     * autorité, additionnel ; sauf le pseudo-enregistrement EDNS) est remplacée par
     * [ttl] appliqué à l'ancienne valeur. Sert à resservir une réponse mise en cache
     * avec la durée qui lui RESTE. Null si le message est illisible ou incomplet : il
     * ne doit alors pas être resservi.
     */
    fun rewriteTtls(response: ByteArray, ttl: (Long) -> Long): ByteArray? {
        if (response.size < HEADER) return null
        val out = response.copyOf()
        var i = HEADER
        repeat(u16(out, 4)) {
            val n = readName(out, i) ?: return null
            i = n.second + 4
            if (i > out.size) return null
        }
        val records = u16(out, 6) + u16(out, 8) + u16(out, 10)
        repeat(records) {
            val n = readName(out, i) ?: return null
            val h = n.second
            if (h + 10 > out.size) return null
            val end = h + 10 + u16(out, h + 8)
            if (end > out.size) return null
            if (u16(out, h) != TYPE_OPT) {
                val old = ((u16(out, h + 4).toLong() shl 16) or u16(out, h + 6).toLong()) and 0xFFFFFFFFL
                val v = ttl(old).coerceIn(0L, 0x7FFFFFFFL)
                setU16(out, h + 4, (v ushr 16).toInt() and 0xFFFF)
                setU16(out, h + 6, v.toInt() and 0xFFFF)
            }
            i = end
        }
        return out
    }

    /** Recopie [response] avec l'identifiant de [query] (réponse relayée). */
    fun withId(response: ByteArray, query: ByteArray): ByteArray {
        if (response.size < 2 || query.size < 2) return response
        val out = response.copyOf()
        out[0] = query[0]; out[1] = query[1]
        return out
    }

    /** En-tête + question recopiés, QR=1, RA=1, opcode et RD conservés, compteurs remis à zéro. */
    private fun reply(query: ByteArray, q: Question, rcode: Int, answers: Int): ByteArray {
        val out = query.copyOf(q.questionEnd)
        out[2] = ((query[2].toInt() and 0x79) or 0x80).toByte()  // QR=1 ; AA et TC effacés
        out[3] = (0x80 or (rcode and 0x0F)).toByte()             // RA=1 ; Z/AD/CD effacés
        setU16(out, 4, 1); setU16(out, 6, answers); setU16(out, 8, 0); setU16(out, 10, 0)
        return out
    }

    /** Encode un nom en étiquettes. Null si une étiquette dépasse 63 octets ou le nom 253. */
    fun encodeName(name: String): ByteArray? {
        val trimmed = name.trim().trimEnd('.')
        if (trimmed.length > MAX_NAME) return null
        val out = ArrayList<Byte>(trimmed.length + 2)
        if (trimmed.isNotEmpty()) {
            for (label in trimmed.split('.')) {
                if (label.isEmpty() || label.length > 63) return null
                out.add(label.length.toByte())
                for (c in label) { if (c.code > 0xFF) return null; out.add(c.code.toByte()) }
            }
        }
        out.add(0.toByte())
        return out.toByteArray()
    }

    private fun lower(b: Int): Char = if (b in 0x41..0x5A) (b + 0x20).toChar() else b.toChar()

    fun u16(b: ByteArray, off: Int): Int = ((b[off].toInt() and 0xFF) shl 8) or (b[off + 1].toInt() and 0xFF)
    internal fun setU16(b: ByteArray, off: Int, v: Int) {
        b[off] = ((v ushr 8) and 0xFF).toByte(); b[off + 1] = (v and 0xFF).toByte()
    }
}

/**
 * Enveloppe IP (v4 ET v6) + UDP : lecture des paquets sortants du tunnel et
 * fabrication des réponses à y réinjecter. Pur, testé en JVM (IpUdpTest).
 */
object IpUdp {

    class Datagram(
        val srcIp: ByteArray, val dstIp: ByteArray,
        val srcPort: Int, val dstPort: Int,
        val payload: ByteArray,
    ) {
        val isIpv6: Boolean get() = srcIp.size == 16
    }

    /**
     * Décode un paquet IPv4/UDP ou IPv6/UDP. Null pour tout le reste (TCP, ICMP,
     * fragments, en-têtes d'extension IPv6, paquet incohérent) : ces paquets ne
     * sont pas servis par le résolveur local.
     */
    fun parse(packet: ByteArray, length: Int): Datagram? {
        if (length < 1 || length > packet.size) return null
        return when ((packet[0].toInt() and 0xF0) ushr 4) {
            4 -> parseV4(packet, length)
            6 -> parseV6(packet, length)
            else -> null
        }
    }

    private fun parseV4(p: ByteArray, length: Int): Datagram? {
        if (length < 28) return null
        val ihl = (p[0].toInt() and 0x0F) * 4
        if (ihl < 20 || ihl + 8 > length) return null
        if (p[9].toInt() and 0xFF != 17) return null                 // UDP seulement
        if ((DnsPacket.u16(p, 6) and 0x3FFF) != 0) return null       // fragment (MF ou décalage)
        val total = DnsPacket.u16(p, 2)
        if (total < ihl + 8 || total > length) return null
        return udp(p, ihl, total, p.copyOfRange(12, 16), p.copyOfRange(16, 20))
    }

    private fun parseV6(p: ByteArray, length: Int): Datagram? {
        if (length < 48) return null
        if (p[6].toInt() and 0xFF != 17) return null                 // UDP directement après l'en-tête
        val total = 40 + DnsPacket.u16(p, 4)
        if (total < 48 || total > length) return null
        return udp(p, 40, total, p.copyOfRange(8, 24), p.copyOfRange(24, 40))
    }

    private fun udp(p: ByteArray, off: Int, total: Int, src: ByteArray, dst: ByteArray): Datagram? {
        val udpLen = DnsPacket.u16(p, off + 4)
        if (udpLen < 8 || off + udpLen > total) return null
        return Datagram(src, dst, DnsPacket.u16(p, off), DnsPacket.u16(p, off + 2), p.copyOfRange(off + 8, off + udpLen))
    }

    /**
     * Construit un paquet IP/UDP de [srcIp]:[srcPort] vers [dstIp]:[dstPort]
     * (IPv4 si les adresses font 4 octets, IPv6 si elles en font 16). Les sommes de
     * contrôle IP (v4) et UDP (obligatoire en v6) sont calculées.
     */
    fun build(srcIp: ByteArray, srcPort: Int, dstIp: ByteArray, dstPort: Int, payload: ByteArray): ByteArray {
        require(srcIp.size == dstIp.size && (srcIp.size == 4 || srcIp.size == 16)) { "adresses IP incohérentes" }
        val v6 = srcIp.size == 16
        val ipLen = if (v6) 40 else 20
        val udpLen = 8 + payload.size
        val b = ByteArray(ipLen + udpLen)
        if (v6) {
            b[0] = 0x60
            DnsPacket.setU16(b, 4, udpLen)       // longueur de charge utile
            b[6] = 17                            // en-tête suivant : UDP
            b[7] = 64                            // limite de sauts
            System.arraycopy(srcIp, 0, b, 8, 16)
            System.arraycopy(dstIp, 0, b, 24, 16)
        } else {
            b[0] = 0x45                          // version 4, IHL 5
            DnsPacket.setU16(b, 2, b.size)       // longueur totale
            DnsPacket.setU16(b, 6, 0x4000)       // DF
            b[8] = 64                            // TTL
            b[9] = 17                            // UDP
            System.arraycopy(srcIp, 0, b, 12, 4)
            System.arraycopy(dstIp, 0, b, 16, 4)
            DnsPacket.setU16(b, 10, fold(sum(b, 0, 20, 0L)))
        }
        DnsPacket.setU16(b, ipLen, srcPort)
        DnsPacket.setU16(b, ipLen + 2, dstPort)
        DnsPacket.setU16(b, ipLen + 4, udpLen)
        System.arraycopy(payload, 0, b, ipLen + 8, payload.size)
        val c = udpChecksum(b, ipLen, udpLen, srcIp, dstIp)
        DnsPacket.setU16(b, ipLen + 6, if (c == 0) 0xFFFF else c)    // 0 = « pas de somme » en UDP
        return b
    }

    /** Somme de contrôle UDP (pseudo-en-tête v4 ou v6 + segment), champ somme supposé à 0. */
    fun udpChecksum(packet: ByteArray, udpOff: Int, udpLen: Int, srcIp: ByteArray, dstIp: ByteArray): Int {
        var s = sum(srcIp, 0, srcIp.size, 0L)
        s = sum(dstIp, 0, dstIp.size, s)
        s += 17L + udpLen.toLong()
        s = sum(packet, udpOff, udpLen, s)
        return fold(s)
    }

    /** Somme Internet (RFC 1071) non repliée de [len] octets à [off], ajoutée à [start]. */
    internal fun sum(b: ByteArray, off: Int, len: Int, start: Long): Long {
        var s = start
        var i = off
        while (i < off + len - 1) {
            s += (((b[i].toInt() and 0xFF) shl 8) or (b[i + 1].toInt() and 0xFF)).toLong()
            i += 2
        }
        if ((len and 1) == 1) s += ((b[off + len - 1].toInt() and 0xFF) shl 8).toLong()
        return s
    }

    /** Repli et complément à un de [sum] : la valeur à écrire dans le champ somme. */
    internal fun fold(sum: Long): Int {
        var s = sum
        while (s shr 16 != 0L) s = (s and 0xFFFF) + (s shr 16)
        return (s.inv() and 0xFFFF).toInt()
    }
}

/**
 * Enveloppe IP (v4 ET v6) + TCP : refus IMMÉDIAT des connexions TCP vers le
 * résolveur virtuel. Pur, testé en JVM (IpTcpTest).
 *
 * Le système tente le DNS sur TCP (port 53) et le DNS sur TLS opportuniste (port
 * 853) vers notre résolveur ; le filtre ne sert que l'UDP. Sans réponse, le client
 * attendrait un délai avant de se replier sur l'UDP ; un RST le fait se replier
 * tout de suite. Aucune donnée n'est lue : seuls les en-têtes du SYN le sont.
 */
object IpTcp {

    private const val PROTO_TCP = 6
    private const val SYN = 0x02
    private const val RST = 0x04
    private const val ACK = 0x10
    private const val TCP_HEADER = 20

    /** Ouverture de connexion TCP (SYN sans ACK) lue dans le tunnel. [seq] : numéro de séquence (32 bits). */
    data class Syn(val srcIp: ByteArray, val dstIp: ByteArray, val srcPort: Int, val dstPort: Int, val seq: Long) {
        override fun equals(other: Any?): Boolean = other is Syn &&
            srcIp.contentEquals(other.srcIp) && dstIp.contentEquals(other.dstIp) &&
            srcPort == other.srcPort && dstPort == other.dstPort && seq == other.seq

        override fun hashCode(): Int {
            var h = srcIp.contentHashCode()
            h = 31 * h + dstIp.contentHashCode()
            h = 31 * h + srcPort
            h = 31 * h + dstPort
            return 31 * h + seq.hashCode()
        }
    }

    /**
     * Décode une ouverture de connexion IPv4/TCP ou IPv6/TCP : drapeau SYN posé, ACK
     * (et RST) absents. Null pour tout le reste (UDP, segment d'une connexion,
     * fragments, en-têtes d'extension IPv6, paquet incohérent).
     */
    fun parseSyn(packet: ByteArray, length: Int): Syn? {
        if (length < 1 || length > packet.size) return null
        val p = packet
        val ipLen: Int
        val total: Int
        val src: ByteArray
        val dst: ByteArray
        when ((p[0].toInt() and 0xF0) ushr 4) {
            4 -> {
                if (length < 20 + TCP_HEADER) return null
                ipLen = (p[0].toInt() and 0x0F) * 4
                if (ipLen < 20) return null
                if (p[9].toInt() and 0xFF != PROTO_TCP) return null
                if ((DnsPacket.u16(p, 6) and 0x3FFF) != 0) return null          // fragment (MF ou décalage)
                total = DnsPacket.u16(p, 2)
                src = p.copyOfRange(12, 16); dst = p.copyOfRange(16, 20)
            }
            6 -> {
                if (length < 40 + TCP_HEADER) return null
                ipLen = 40
                if (p[6].toInt() and 0xFF != PROTO_TCP) return null              // TCP directement après l'en-tête
                total = 40 + DnsPacket.u16(p, 4)
                src = p.copyOfRange(8, 24); dst = p.copyOfRange(24, 40)
            }
            else -> return null
        }
        if (total < ipLen + TCP_HEADER || total > length) return null
        val dataOffset = ((p[ipLen + 12].toInt() and 0xF0) ushr 4) * 4
        if (dataOffset < TCP_HEADER || ipLen + dataOffset > total) return null
        val flags = p[ipLen + 13].toInt() and 0xFF
        if (flags and SYN == 0 || flags and (ACK or RST) != 0) return null
        val seq = (DnsPacket.u16(p, ipLen + 4).toLong() shl 16) or DnsPacket.u16(p, ipLen + 6).toLong()
        return Syn(src, dst, DnsPacket.u16(p, ipLen), DnsPacket.u16(p, ipLen + 2), seq)
    }

    /**
     * Refus de [syn] : paquet de la DESTINATION vers la SOURCE (src = syn.dstIp:dstPort,
     * dst = syn.srcIp:srcPort), drapeaux RST|ACK, seq = 0, ack = syn.seq + 1 (modulo
     * 2^32), fenêtre 0, en-tête TCP de 20 octets ; sommes de contrôle IPv4 et TCP
     * (pseudo-en-tête v4 ou v6) calculées.
     */
    fun buildRst(syn: Syn): ByteArray {
        val src = syn.dstIp
        val dst = syn.srcIp
        require(src.size == dst.size && (src.size == 4 || src.size == 16)) { "adresses IP incohérentes" }
        val v6 = src.size == 16
        val ipLen = if (v6) 40 else 20
        val b = ByteArray(ipLen + TCP_HEADER)
        if (v6) {
            b[0] = 0x60
            DnsPacket.setU16(b, 4, TCP_HEADER)    // longueur de charge utile
            b[6] = PROTO_TCP.toByte()             // en-tête suivant : TCP
            b[7] = 64                             // limite de sauts
            System.arraycopy(src, 0, b, 8, 16)
            System.arraycopy(dst, 0, b, 24, 16)
        } else {
            b[0] = 0x45                           // version 4, IHL 5
            DnsPacket.setU16(b, 2, b.size)        // longueur totale
            DnsPacket.setU16(b, 6, 0x4000)        // DF
            b[8] = 64                             // TTL
            b[9] = PROTO_TCP.toByte()
            System.arraycopy(src, 0, b, 12, 4)
            System.arraycopy(dst, 0, b, 16, 4)
            DnsPacket.setU16(b, 10, IpUdp.fold(IpUdp.sum(b, 0, 20, 0L)))
        }
        val ack = (syn.seq + 1) and 0xFFFFFFFFL
        DnsPacket.setU16(b, ipLen, syn.dstPort)
        DnsPacket.setU16(b, ipLen + 2, syn.srcPort)
        // seq = 0 (octets 4 à 7 laissés à zéro)
        DnsPacket.setU16(b, ipLen + 8, (ack ushr 16).toInt())
        DnsPacket.setU16(b, ipLen + 10, (ack and 0xFFFF).toInt())
        b[ipLen + 12] = ((TCP_HEADER / 4) shl 4).toByte()
        b[ipLen + 13] = (RST or ACK).toByte()
        // fenêtre, somme et pointeur urgent : 0 avant calcul de la somme
        var s = IpUdp.sum(src, 0, src.size, 0L)
        s = IpUdp.sum(dst, 0, dst.size, s)
        s += PROTO_TCP.toLong() + TCP_HEADER
        s = IpUdp.sum(b, ipLen, TCP_HEADER, s)
        DnsPacket.setU16(b, ipLen + 16, IpUdp.fold(s))
        return b
    }
}
