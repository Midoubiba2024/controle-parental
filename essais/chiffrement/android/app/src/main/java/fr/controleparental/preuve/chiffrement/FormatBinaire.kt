package fr.controleparental.preuve.chiffrement

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest

/**
 * Format binaire canonique unique (docs/32 § 4), identique octet par octet à `format-binaire.ts`.
 * Remplace CBOR déterministe + COSE_Sign1 par un encodage ordonné à longueurs big-endian.
 */
object FormatBinaire {
    val PREFIXE_FORMAT = byteArrayOf(0x43, 0x50, 0x31) // "CP1"
    const val VERSION_FORMAT = 1
    const val SUITE_CRYPTO_V1 = 1

    const val DOMAINE_MESSAGE = 0x01
    const val DOMAINE_DESCRIPTEUR = 0x02
    const val DOMAINE_BLOC = 0x03
    const val DOMAINE_ENVELOPPE = 0x04
    const val DOMAINE_REGISTRE = 0x05
    const val DOMAINE_LIAISON = 0x06
    const val DOMAINE_SIGNATURE_MESSAGE = 0x11
    const val DOMAINE_PAQUET_MESSAGE = 0x21

    class EcrivainBinaire {
        private val out = ByteArrayOutputStream()

        fun u8(v: Int): EcrivainBinaire {
            require(v in 0..0xFF) { "u8 hors bornes : $v" }
            out.write(v)
            return this
        }

        fun u16(v: Int): EcrivainBinaire {
            require(v in 0..0xFFFF) { "u16 hors bornes : $v" }
            out.write((v ushr 8) and 0xFF)
            out.write(v and 0xFF)
            return this
        }

        fun u32(v: Long): EcrivainBinaire {
            require(v in 0L..0xFFFFFFFFL) { "u32 hors bornes : $v" }
            out.write(((v ushr 24) and 0xFF).toInt())
            out.write(((v ushr 16) and 0xFF).toInt())
            out.write(((v ushr 8) and 0xFF).toInt())
            out.write((v and 0xFF).toInt())
            return this
        }

        fun u64(v: Long): EcrivainBinaire {
            require(v >= 0L) { "u64 négatif : $v" }
            for (shift in 56 downTo 0 step 8) {
                out.write(((v ushr shift) and 0xFF).toInt())
            }
            return this
        }

        fun octetsFixes(donnees: ByteArray, tailleAttendue: Int): EcrivainBinaire {
            require(donnees.size == tailleAttendue) {
                "Longueur fixe invalide : ${donnees.size} au lieu de $tailleAttendue"
            }
            out.write(donnees)
            return this
        }

        fun octets(donnees: ByteArray): EcrivainBinaire {
            u32(donnees.size.toLong())
            out.write(donnees)
            return this
        }

        fun texte(chaine: String): EcrivainBinaire = octets(chaine.toByteArray(Charsets.UTF_8))

        fun <T> optionnel(valeur: T?, ecrire: (EcrivainBinaire, T) -> Unit): EcrivainBinaire {
            if (valeur == null) {
                u8(0)
            } else {
                u8(1)
                ecrire(this, valeur)
            }
            return this
        }

        fun <T> liste(elements: List<T>, ecrire: (EcrivainBinaire, T) -> Unit): EcrivainBinaire {
            u16(elements.size)
            for (el in elements) ecrire(this, el)
            return this
        }

        fun terminer(): ByteArray = out.toByteArray()
    }

    class LecteurBinaire(private val buf: ByteArray) {
        private var pos = 0

        fun u8(): Int {
            exiger(1)
            return buf[pos++].toInt() and 0xFF
        }

        fun u16(): Int {
            exiger(2)
            val v = ((buf[pos].toInt() and 0xFF) shl 8) or (buf[pos + 1].toInt() and 0xFF)
            pos += 2
            return v
        }

        fun u32(): Long {
            exiger(4)
            val v = ((buf[pos].toLong() and 0xFF) shl 24) or
                ((buf[pos + 1].toLong() and 0xFF) shl 16) or
                ((buf[pos + 2].toLong() and 0xFF) shl 8) or
                (buf[pos + 3].toLong() and 0xFF)
            pos += 4
            return v
        }

        fun u64(): Long {
            exiger(8)
            var v = 0L
            for (i in 0 until 8) {
                v = (v shl 8) or (buf[pos + i].toLong() and 0xFF)
            }
            pos += 8
            return v
        }

        fun octetsFixes(taille: Int): ByteArray {
            exiger(taille)
            val res = buf.copyOfRange(pos, pos + taille)
            pos += taille
            return res
        }

        fun octets(): ByteArray {
            val taille = u32()
            require(taille <= Int.MAX_VALUE) { "Longueur trop grande : $taille" }
            return octetsFixes(taille.toInt())
        }

        fun texte(): String = texteUtf8Strict(octets())

        fun <T> optionnel(lire: (LecteurBinaire) -> T): T? = when (val d = u8()) {
            0 -> null
            1 -> lire(this)
            else -> throw IllegalArgumentException("Drapeau optionnel invalide : $d")
        }

        fun <T> liste(lire: (LecteurBinaire) -> T): List<T> {
            val n = u16()
            val out = ArrayList<T>(n)
            for (i in 0 until n) out.add(lire(this))
            return out
        }

        fun verifierFin() {
            require(pos == buf.size) { "Octets excédentaires en fin de flux : ${buf.size - pos}" }
        }

        private fun exiger(n: Int) {
            // Soustraction, jamais `pos + n` : une longueur annoncée de 2 Go déborderait et passerait le contrôle.
            require(n >= 0 && n <= buf.size - pos) {
                "Flux tronqué (position $pos, besoin $n, taille ${buf.size})"
            }
        }
    }

    /** UTF-8 strict, comme `TextDecoder(fatal)` côté web : jamais de caractère remplacé en silence. */
    fun texteUtf8Strict(octets: ByteArray): String = try {
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(octets))
            .toString()
    } catch (e: CharacterCodingException) {
        throw IllegalArgumentException("Texte UTF-8 invalide", e)
    }

    fun uuidVersOctets(uuid: String): ByteArray {
        val propre = uuid.replace("-", "").lowercase()
        require(propre.length == 32 && propre.all { it in '0'..'9' || it in 'a'..'f' }) {
            "UUID invalide : $uuid"
        }
        return hexVersOctets(propre)
    }

    fun octetsVersUuid(b: ByteArray): String {
        require(b.size == 16) { "Longueur UUID invalide : ${b.size}" }
        val h = octetsVersHex(b)
        return "${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}"
    }

    fun octetsVersHex(b: ByteArray): String {
        val chars = CharArray(b.size * 2)
        val hex = "0123456789abcdef"
        for (i in b.indices) {
            val v = b[i].toInt() and 0xFF
            chars[i * 2] = hex[v ushr 4]
            chars[i * 2 + 1] = hex[v and 0x0F]
        }
        return String(chars)
    }

    fun hexVersOctets(hex: String): ByteArray {
        require(hex.length % 2 == 0) { "Hexadécimal de longueur impaire : ${hex.length}" }
        val out = ByteArray(hex.length / 2)
        for (i in out.indices) {
            val hi = Character.digit(hex[i * 2], 16)
            val lo = Character.digit(hex[i * 2 + 1], 16)
            require(hi >= 0 && lo >= 0) { "Caractère hexadécimal invalide" }
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }

    fun egaliteConstante(a: ByteArray, b: ByteArray): Boolean = MessageDigest.isEqual(a, b)

    private fun ecrireEnteteFormat(w: EcrivainBinaire, domaine: Int) {
        w.octetsFixes(PREFIXE_FORMAT, 3).u8(domaine).u8(VERSION_FORMAT)
    }

    private fun verifierEnteteFormat(r: LecteurBinaire, domaineAttendu: Int) {
        val pref = r.octetsFixes(3)
        require(egaliteConstante(pref, PREFIXE_FORMAT)) { "Préfixe de format invalide" }
        val dom = r.u8()
        require(dom == domaineAttendu) { "Domaine invalide : $dom != $domaineAttendu" }
        val ver = r.u8()
        require(ver == VERSION_FORMAT) { "Version non prise en charge : $ver" }
    }

    data class ContexteEnveloppe(
        val familleUuid: String,
        val enfantUuid: String,
        val epoque: Long,
        val empreinteRegistre: ByteArray,
        val emetteurId: String,
        val destinataireId: String,
        val roleDestinataire: String,
        val empreinteCleDestinataire: ByteArray,
    )

    fun encoderInfoEnveloppe(ctx: ContexteEnveloppe): ByteArray {
        val w = EcrivainBinaire()
        ecrireEnteteFormat(w, DOMAINE_ENVELOPPE)
        w.u8(SUITE_CRYPTO_V1)
            .octetsFixes(uuidVersOctets(ctx.familleUuid), 16)
            .octetsFixes(uuidVersOctets(ctx.enfantUuid), 16)
            .u32(ctx.epoque)
            .octetsFixes(ctx.empreinteRegistre, 32)
            .texte(ctx.emetteurId)
            .texte(ctx.destinataireId)
            .texte(ctx.roleDestinataire)
            .octetsFixes(ctx.empreinteCleDestinataire, 32)
        return w.terminer()
    }

    data class EnteteMessage(
        val familleUuid: String,
        val enfantUuid: String,
        val epoque: Long,
        val empreinteRegistre: ByteArray,
        val roleAuteur: String,
        val auteurId: String,
        val installationSignataire: String,
        val appairageUuid: String?,
        val messageUuid: String,
        val reponseAUuid: String?,
        val piecesUuids: List<String>,
        val referenceAffichageUuid: String?,
        val sel: ByteArray,
    )

    fun encoderEnteteMessage(e: EnteteMessage): ByteArray {
        val w = EcrivainBinaire()
        ecrireEnteteFormat(w, DOMAINE_MESSAGE)
        w.u8(SUITE_CRYPTO_V1)
            .octetsFixes(uuidVersOctets(e.familleUuid), 16)
            .octetsFixes(uuidVersOctets(e.enfantUuid), 16)
            .u32(e.epoque)
            .octetsFixes(e.empreinteRegistre, 32)
            .texte(e.roleAuteur)
            .texte(e.auteurId)
            .texte(e.installationSignataire)
            .optionnel(e.appairageUuid) { bw, v -> bw.octetsFixes(uuidVersOctets(v), 16) }
            .octetsFixes(uuidVersOctets(e.messageUuid), 16)
            .optionnel(e.reponseAUuid) { bw, v -> bw.octetsFixes(uuidVersOctets(v), 16) }
            .liste(e.piecesUuids) { bw, v -> bw.octetsFixes(uuidVersOctets(v), 16) }
            .optionnel(e.referenceAffichageUuid) { bw, v -> bw.octetsFixes(uuidVersOctets(v), 16) }
            .octetsFixes(e.sel, 32)
        return w.terminer()
    }

    fun decoderEnteteMessage(octets: ByteArray): EnteteMessage {
        val r = LecteurBinaire(octets)
        verifierEnteteFormat(r, DOMAINE_MESSAGE)
        val suite = r.u8()
        require(suite == SUITE_CRYPTO_V1) { "Suite crypto inconnue : $suite" }
        val familleUuid = octetsVersUuid(r.octetsFixes(16))
        val enfantUuid = octetsVersUuid(r.octetsFixes(16))
        val epoque = r.u32()
        val empreinteRegistre = r.octetsFixes(32)
        val role = r.texte()
        require(role == "parent" || role == "enfant") { "Rôle invalide : $role" }
        val auteurId = r.texte()
        val installationSignataire = r.texte()
        val appairageUuid = r.optionnel { octetsVersUuid(it.octetsFixes(16)) }
        val messageUuid = octetsVersUuid(r.octetsFixes(16))
        val reponseAUuid = r.optionnel { octetsVersUuid(it.octetsFixes(16)) }
        val piecesUuids = r.liste { octetsVersUuid(it.octetsFixes(16)) }
        val referenceAffichageUuid = r.optionnel { octetsVersUuid(it.octetsFixes(16)) }
        val sel = r.octetsFixes(32)
        r.verifierFin()
        return EnteteMessage(
            familleUuid = familleUuid,
            enfantUuid = enfantUuid,
            epoque = epoque,
            empreinteRegistre = empreinteRegistre,
            roleAuteur = role,
            auteurId = auteurId,
            installationSignataire = installationSignataire,
            appairageUuid = appairageUuid,
            messageUuid = messageUuid,
            reponseAUuid = reponseAUuid,
            piecesUuids = piecesUuids,
            referenceAffichageUuid = referenceAffichageUuid,
            sel = sel,
        )
    }

    fun encoderEntreeSignatureMessage(
        enteteOctets: ByteArray,
        iv12: ByteArray,
        chiffreAvecTag: ByteArray,
        empreintesDescripteurs: List<ByteArray>,
    ): ByteArray {
        val w = EcrivainBinaire()
        ecrireEnteteFormat(w, DOMAINE_SIGNATURE_MESSAGE)
        w.octets(enteteOctets)
            .octetsFixes(iv12, 12)
            .octets(chiffreAvecTag)
            .liste(empreintesDescripteurs) { bw, h -> bw.octetsFixes(h, 32) }
        return w.terminer()
    }

    data class PaquetMessage(
        val enteteOctets: ByteArray,
        val iv12: ByteArray,
        val chiffreAvecTag: ByteArray,
        val empreintesDescripteurs: List<ByteArray>,
        val signature64: ByteArray,
    )

    fun encoderPaquetMessage(p: PaquetMessage): ByteArray {
        val w = EcrivainBinaire()
        ecrireEnteteFormat(w, DOMAINE_PAQUET_MESSAGE)
        w.octets(p.enteteOctets)
            .octetsFixes(p.iv12, 12)
            .octets(p.chiffreAvecTag)
            .liste(p.empreintesDescripteurs) { bw, h -> bw.octetsFixes(h, 32) }
            .octetsFixes(p.signature64, 64)
        return w.terminer()
    }

    fun decoderPaquetMessage(octets: ByteArray): PaquetMessage {
        val r = LecteurBinaire(octets)
        verifierEnteteFormat(r, DOMAINE_PAQUET_MESSAGE)
        val enteteOctets = r.octets()
        val iv12 = r.octetsFixes(12)
        val chiffreAvecTag = r.octets()
        val empreintesDescripteurs = r.liste { it.octetsFixes(32) }
        val signature64 = r.octetsFixes(64)
        r.verifierFin()
        return PaquetMessage(enteteOctets, iv12, chiffreAvecTag, empreintesDescripteurs, signature64)
    }

    fun encoderAadBloc(
        enteteMessageOctets: ByteArray,
        pieceUuid: String,
        indiceBloc: Int,
        totalBlocs: Int,
        tailleUtileBloc: Int,
        tailleTotaleFichier: Long,
    ): ByteArray {
        val w = EcrivainBinaire()
        ecrireEnteteFormat(w, DOMAINE_BLOC)
        w.octets(enteteMessageOctets)
            .octetsFixes(uuidVersOctets(pieceUuid), 16)
            .u32(indiceBloc.toLong())
            .u32(totalBlocs.toLong())
            .u32(tailleUtileBloc.toLong())
            .u64(tailleTotaleFichier)
        return w.terminer()
    }
}
