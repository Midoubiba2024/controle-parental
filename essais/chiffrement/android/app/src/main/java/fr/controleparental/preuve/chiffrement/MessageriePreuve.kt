package fr.controleparental.preuve.chiffrement

import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Chiffrement / vérification des messages (IV aléatoire 96 bits + signature ECDSA P-256 R||S)
 * et chiffrement par blocs de 256 Kio pour la vidéo de 20 Mio (IV aléatoire 96 bits par bloc).
 */
object MessageriePreuve {
    const val TAILLE_BLOC_FICHIER = 256 * 1024 // 256 Kio
    const val TAILLE_VIDEO_20_MIO = 20 * 1024 * 1024 // 20 971 520 octets = 80 blocs
    const val SURCOUT_BLOC = 12 + 16 // IV 96 bits + étiquette GCM 128 bits

    private val alea = SecureRandom()

    fun aleatoire(n: Int): ByteArray = ByteArray(n).also { alea.nextBytes(it) }

    fun sha256(donnees: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(donnees)

    private fun deriverCleMessage(cleEpoque32: ByteArray, sel32: ByteArray, enteteOctets: ByteArray): SecretKeySpec {
        require(cleEpoque32.size == 32) { "Clé d'époque doit faire 32 octets" }
        val prk = HpkeSolutionB.hkdfExtract(sel32, cleEpoque32)
        val cle = HpkeSolutionB.hkdfExpand(prk, enteteOctets, 32)
        return SecretKeySpec(cle, "AES")
    }

    /** Conversion stricte ASN.1 DER (sortie JCA `SHA256withECDSA`) -> 64 octets fixes `R || S` (format WebCrypto). */
    fun derVersP1363(der: ByteArray): ByteArray {
        require(der.size >= 8 && der[0] == 0x30.toByte()) { "Signature DER invalide" }
        val seqLen = der[1].toInt() and 0xFF
        require(seqLen + 2 == der.size) { "Longueur séquence DER incohérente" }
        var idx = 2
        require(der[idx++] == 0x02.toByte()) { "Balise entier R manquante" }
        val rLen = der[idx++].toInt() and 0xFF
        require(rLen > 0 && idx + rLen <= der.size) { "Longueur R invalide" }
        val rBrut = der.copyOfRange(idx, idx + rLen)
        idx += rLen
        require(idx + 2 <= der.size && der[idx++] == 0x02.toByte()) { "Balise entier S manquante" }
        val sLen = der[idx++].toInt() and 0xFF
        require(sLen > 0 && idx + sLen == der.size) { "Longueur S invalide" }
        val sBrut = der.copyOfRange(idx, idx + sLen)

        val out = ByteArray(64)
        copierEntierVers32(rBrut, out, 0)
        copierEntierVers32(sBrut, out, 32)
        return out
    }

    private fun copierEntierVers32(entierDer: ByteArray, dest: ByteArray, offset: Int) {
        var debut = 0
        while (debut < entierDer.size - 1 && entierDer[debut] == 0.toByte()) debut++
        val utile = entierDer.size - debut
        require(utile in 1..32) { "Entier ECDSA trop long : $utile octets" }
        System.arraycopy(entierDer, debut, dest, offset + (32 - utile), utile)
    }

    /** Conversion stricte 64 octets fixes `R || S` -> ASN.1 DER pour vérification JCA `SHA256withECDSA`. */
    fun p1363VersDer(sig64: ByteArray): ByteArray {
        require(sig64.size == 64) { "Signature R||S attendue sur 64 octets" }
        val r = entier32VersDer(sig64, 0)
        val s = entier32VersDer(sig64, 32)
        val seqLen = 2 + r.size + 2 + s.size
        val out = ByteArray(2 + seqLen)
        var pos = 0
        out[pos++] = 0x30
        out[pos++] = seqLen.toByte()
        out[pos++] = 0x02
        out[pos++] = r.size.toByte()
        System.arraycopy(r, 0, out, pos, r.size)
        pos += r.size
        out[pos++] = 0x02
        out[pos++] = s.size.toByte()
        System.arraycopy(s, 0, out, pos, s.size)
        return out
    }

    private fun entier32VersDer(src: ByteArray, offset: Int): ByteArray {
        var debut = offset
        val fin = offset + 32
        while (debut < fin - 1 && src[debut] == 0.toByte()) debut++
        val besoinZero = (src[debut].toInt() and 0x80) != 0
        val len = (fin - debut) + if (besoinZero) 1 else 0
        val out = ByteArray(len)
        var pos = 0
        if (besoinZero) out[pos++] = 0
        System.arraycopy(src, debut, out, pos, fin - debut)
        return out
    }

    data class ResultatMessageChiffre(
        val paquetOctets: ByteArray,
        val iv12: ByteArray,
        val enteteOctets: ByteArray,
    )

    fun chiffrerMessage(
        cleEpoque32: ByteArray,
        cleSignaturePrivee: PrivateKey,
        enteteSansSel: FormatBinaire.EnteteMessage,
        texteClair: String,
        empreintesDescripteurs: List<ByteArray> = emptyList(),
        selForce: ByteArray? = null,
        ivForce: ByteArray? = null,
    ): ResultatMessageChiffre {
        val sel = selForce ?: aleatoire(32)
        val iv12 = ivForce ?: aleatoire(12)
        require(iv12.size == 12) { "IV 96 bits requis" }
        val entete = enteteSansSel.copy(sel = sel)
        val enteteOctets = FormatBinaire.encoderEnteteMessage(entete)
        val cleAes = deriverCleMessage(cleEpoque32, sel, enteteOctets)

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, cleAes, GCMParameterSpec(128, iv12))
        cipher.updateAAD(enteteOctets)
        val chiffreAvecTag = cipher.doFinal(texteClair.toByteArray(Charsets.UTF_8))

        val entreeSignature = FormatBinaire.encoderEntreeSignatureMessage(
            enteteOctets,
            iv12,
            chiffreAvecTag,
            empreintesDescripteurs,
        )
        val sig = Signature.getInstance("SHA256withECDSA")
        sig.initSign(cleSignaturePrivee)
        sig.update(entreeSignature)
        val signature64 = derVersP1363(sig.sign())

        val paquetOctets = FormatBinaire.encoderPaquetMessage(
            FormatBinaire.PaquetMessage(
                enteteOctets = enteteOctets,
                iv12 = iv12,
                chiffreAvecTag = chiffreAvecTag,
                empreintesDescripteurs = empreintesDescripteurs,
                signature64 = signature64,
            ),
        )
        return ResultatMessageChiffre(paquetOctets, iv12, enteteOctets)
    }

    /**
     * Ligne du registre approuvé qui correspond à la clé publique passée à la vérification.
     * Jamais recopiée depuis l'en-tête reçu : sinon un parent pourrait signer au nom de l'enfant.
     */
    data class SignataireApprouve(
        val auteurId: String,
        val role: String,
        val installation: String,
        val appairageUuid: String?,
    )

    data class ContexteAttenduMessage(
        val familleUuid: String,
        val enfantUuid: String,
        val epoque: Long,
        val empreinteRegistre: ByteArray,
        val signataire: SignataireApprouve,
    )

    data class ResultatMessageOuvert(
        val texte: String,
        val entete: FormatBinaire.EnteteMessage,
        val iv12: ByteArray,
    )

    fun dechiffrerEtVerifierMessage(
        cleEpoque32: ByteArray,
        cleSignaturePublique: PublicKey,
        paquetOctets: ByteArray,
        attendu: ContexteAttenduMessage,
    ): ResultatMessageOuvert {
        val paquet = FormatBinaire.decoderPaquetMessage(paquetOctets)
        val entete = FormatBinaire.decoderEnteteMessage(paquet.enteteOctets)

        require(entete.familleUuid == attendu.familleUuid) { "Famille différente du contexte attendu" }
        require(entete.enfantUuid == attendu.enfantUuid) { "Enfant différent du contexte attendu" }
        require(entete.epoque == attendu.epoque) { "Époque différente du contexte attendu" }
        require(FormatBinaire.egaliteConstante(entete.empreinteRegistre, attendu.empreinteRegistre)) {
            "Empreinte de registre différente du contexte attendu"
        }
        val signataire = attendu.signataire
        require(entete.auteurId == signataire.auteurId) { "Auteur différent du signataire approuvé" }
        require(entete.roleAuteur == signataire.role) { "Rôle différent du signataire approuvé" }
        require(entete.installationSignataire == signataire.installation) { "Installation différente du signataire approuvé" }
        require(entete.appairageUuid == signataire.appairageUuid) { "Appairage différent du signataire approuvé" }
        require(entete.piecesUuids.size == paquet.empreintesDescripteurs.size) { "Pièces et empreintes en nombre différent" }

        val entreeSignature = FormatBinaire.encoderEntreeSignatureMessage(
            paquet.enteteOctets,
            paquet.iv12,
            paquet.chiffreAvecTag,
            paquet.empreintesDescripteurs,
        )
        val sig = Signature.getInstance("SHA256withECDSA")
        sig.initVerify(cleSignaturePublique)
        sig.update(entreeSignature)
        require(sig.verify(p1363VersDer(paquet.signature64))) { "Signature ECDSA invalide" }

        val cleAes = deriverCleMessage(cleEpoque32, entete.sel, paquet.enteteOctets)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, cleAes, GCMParameterSpec(128, paquet.iv12))
        cipher.updateAAD(paquet.enteteOctets)
        val clair = cipher.doFinal(paquet.chiffreAvecTag)
        return ResultatMessageOuvert(FormatBinaire.texteUtf8Strict(clair), entete, paquet.iv12)
    }

    data class ResultatFichierChiffre(
        val chiffre: ByteArray,
        val nombreBlocs: Int,
        val ivUniques: Boolean,
    )

    fun chiffrerFichierParBlocs(
        cleFichier32: ByteArray,
        enteteMessageOctets: ByteArray,
        pieceUuid: String,
        donnees: ByteArray,
    ): ResultatFichierChiffre {
        require(donnees.isNotEmpty()) { "Fichier vide interdit" }
        val nombreBlocs = (donnees.size + TAILLE_BLOC_FICHIER - 1) / TAILLE_BLOC_FICHIER
        val sortie = ByteArray(donnees.size + nombreBlocs * SURCOUT_BLOC)
        val cleAes = SecretKeySpec(cleFichier32, "AES")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val ivsVus = HashSet<String>(nombreBlocs)

        var posSortie = 0
        for (i in 0 until nombreBlocs) {
            val debut = i * TAILLE_BLOC_FICHIER
            val tailleBloc = minOf(TAILLE_BLOC_FICHIER, donnees.size - debut)
            val iv = aleatoire(12)
            ivsVus.add(FormatBinaire.octetsVersHex(iv))
            val aad = FormatBinaire.encoderAadBloc(
                enteteMessageOctets,
                pieceUuid,
                i,
                nombreBlocs,
                tailleBloc,
                donnees.size.toLong(),
            )
            cipher.init(Cipher.ENCRYPT_MODE, cleAes, GCMParameterSpec(128, iv))
            cipher.updateAAD(aad)
            System.arraycopy(iv, 0, sortie, posSortie, 12)
            posSortie += 12
            posSortie += cipher.doFinal(donnees, debut, tailleBloc, sortie, posSortie)
        }
        return ResultatFichierChiffre(sortie, nombreBlocs, ivsVus.size == nombreBlocs)
    }

    fun dechiffrerFichierParBlocs(
        cleFichier32: ByteArray,
        enteteMessageOctets: ByteArray,
        pieceUuid: String,
        chiffre: ByteArray,
        tailleOriginale: Int,
    ): ByteArray {
        require(tailleOriginale > 0) { "Taille originale invalide" }
        val nombreBlocs = (tailleOriginale + TAILLE_BLOC_FICHIER - 1) / TAILLE_BLOC_FICHIER
        val tailleAttendue = tailleOriginale + nombreBlocs * SURCOUT_BLOC
        require(chiffre.size == tailleAttendue) {
            "Taille chiffrée inattendue : ${chiffre.size} != $tailleAttendue"
        }
        val sortie = ByteArray(tailleOriginale)
        val cleAes = SecretKeySpec(cleFichier32, "AES")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")

        var posEntree = 0
        var posSortie = 0
        for (i in 0 until nombreBlocs) {
            val tailleBloc = minOf(TAILLE_BLOC_FICHIER, tailleOriginale - posSortie)
            val iv = chiffre.copyOfRange(posEntree, posEntree + 12)
            posEntree += 12
            val aad = FormatBinaire.encoderAadBloc(
                enteteMessageOctets,
                pieceUuid,
                i,
                nombreBlocs,
                tailleBloc,
                tailleOriginale.toLong(),
            )
            cipher.init(Cipher.DECRYPT_MODE, cleAes, GCMParameterSpec(128, iv))
            cipher.updateAAD(aad)
            posSortie += cipher.doFinal(chiffre, posEntree, tailleBloc + 16, sortie, posSortie)
            posEntree += tailleBloc + 16
        }
        return sortie
    }
}
