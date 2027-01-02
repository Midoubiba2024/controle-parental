package fr.controleparental.preuve.chiffrement

import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.PublicKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Solution B : fine couche RFC 9180 (HPKE mode Base : DHKEM P-256, HKDF-SHA256, AES-256-GCM)
 * écrite uniquement au-dessus de JCA / AndroidKeyStore (zéro dépendance cryptographique externe).
 * Fonctionne directement avec une clé privée AndroidKeyStore PURPOSE_AGREE_KEY (API 31+).
 */
object HpkeSolutionB {
    private val LABEL_VERSION = "HPKE-v1".toByteArray(Charsets.US_ASCII)
    val SUITE_ID_KEM = byteArrayOf(0x4B, 0x45, 0x4D, 0x00, 0x10) // "KEM" || 0x0010
    val SUITE_ID_HPKE_AES256 = byteArrayOf(
        0x48, 0x50, 0x4B, 0x45, 0x00, 0x10, 0x00, 0x01, 0x00, 0x02,
    ) // "HPKE" || 0x0010 || 0x0001 || 0x0002

    private const val MODE_BASE: Byte = 0x00
    private const val N_SECRET = 32
    private const val N_K = 32
    private const val N_N = 12
    private const val N_H = 32
    private val ZEROS_32 = ByteArray(32)
    private val VIDE = ByteArray(0)

    // Paramètres de courbe NIST P-256 pour valider explicitement chaque point reçu avant ECDH.
    private val P256_P = BigInteger("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff", 16)
    private val P256_A = P256_P.subtract(BigInteger.valueOf(3))
    private val P256_B = BigInteger("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b", 16)
    val P256_ORDER = BigInteger("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551", 16)

    val p256Params: ECParameterSpec by lazy {
        val params = AlgorithmParameters.getInstance("EC")
        params.init(ECGenParameterSpec("secp256r1"))
        params.getParameterSpec(ECParameterSpec::class.java)
    }

    private fun concat(vararg parties: ByteArray): ByteArray {
        var total = 0
        for (p in parties) total += p.size
        val out = ByteArray(total)
        var pos = 0
        for (p in parties) {
            System.arraycopy(p, 0, out, pos, p.size)
            pos += p.size
        }
        return out
    }

    private fun i2osp2(n: Int): ByteArray {
        require(n in 0..0xFFFF) { "i2osp2 hors bornes : $n" }
        return byteArrayOf(((n ushr 8) and 0xFF).toByte(), (n and 0xFF).toByte())
    }

    private fun hmacSha256(cle: ByteArray, donnees: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(if (cle.isEmpty()) ZEROS_32 else cle, "HmacSHA256"))
        return mac.doFinal(donnees)
    }

    fun hkdfExtract(sel: ByteArray, ikm: ByteArray): ByteArray =
        hmacSha256(if (sel.isEmpty()) ZEROS_32 else sel, ikm)

    fun hkdfExpand(prk: ByteArray, info: ByteArray, longueur: Int): ByteArray {
        require(longueur in 0..(255 * N_H)) { "Longueur HKDF invalide : $longueur" }
        if (longueur == 0) return VIDE
        val n = (longueur + N_H - 1) / N_H
        val out = ByteArray(n * N_H)
        var precedent = VIDE
        for (i in 1..n) {
            precedent = hmacSha256(prk, concat(precedent, info, byteArrayOf(i.toByte())))
            System.arraycopy(precedent, 0, out, (i - 1) * N_H, N_H)
        }
        return out.copyOf(longueur)
    }

    fun labeledExtract(sel: ByteArray, etiquette: String, ikm: ByteArray, suiteId: ByteArray): ByteArray {
        val labeledIkm = concat(LABEL_VERSION, suiteId, etiquette.toByteArray(Charsets.US_ASCII), ikm)
        return hkdfExtract(sel, labeledIkm)
    }

    fun labeledExpand(prk: ByteArray, etiquette: String, info: ByteArray, longueur: Int, suiteId: ByteArray): ByteArray {
        val labeledInfo = concat(i2osp2(longueur), LABEL_VERSION, suiteId, etiquette.toByteArray(Charsets.US_ASCII), info)
        return hkdfExpand(prk, labeledInfo, longueur)
    }

    private fun extractAndExpand(dh: ByteArray, kemContext: ByteArray): ByteArray {
        val eaePrk = labeledExtract(VIDE, "eae_prk", dh, SUITE_ID_KEM)
        return labeledExpand(eaePrk, "shared_secret", kemContext, N_SECRET, SUITE_ID_KEM)
    }

    private fun bigIntVers32Octets(v: BigInteger): ByteArray {
        val raw = v.toByteArray()
        val out = ByteArray(32)
        if (raw.size == 32) {
            System.arraycopy(raw, 0, out, 0, 32)
        } else if (raw.size == 33 && raw[0] == 0.toByte()) {
            System.arraycopy(raw, 1, out, 0, 32)
        } else if (raw.size < 32) {
            System.arraycopy(raw, 0, out, 32 - raw.size, raw.size)
        } else {
            throw IllegalArgumentException("Coordonnée P-256 invalide (${raw.size} octets)")
        }
        return out
    }

    fun exporterClePubliqueP256(publicKey: PublicKey): ByteArray {
        val ec = publicKey as? ECPublicKey ?: throw IllegalArgumentException("Clé publique EC attendue")
        val x = bigIntVers32Octets(ec.w.affineX)
        val y = bigIntVers32Octets(ec.w.affineY)
        return concat(byteArrayOf(0x04), x, y)
    }

    fun importerClePubliqueP256(pkBrute65: ByteArray): ECPublicKey {
        require(pkBrute65.size == 65 && pkBrute65[0] == 0x04.toByte()) {
            "Clé publique P-256 non compressée attendue (65 octets, préfixe 0x04)"
        }
        val x = BigInteger(1, pkBrute65.copyOfRange(1, 33))
        val y = BigInteger(1, pkBrute65.copyOfRange(33, 65))
        require(x >= BigInteger.ZERO && x < P256_P && y >= BigInteger.ZERO && y < P256_P) {
            "Point P-256 hors corps Fp"
        }
        val lhs = y.multiply(y).mod(P256_P)
        val rhs = x.pow(3).add(P256_A.multiply(x)).add(P256_B).mod(P256_P)
        require(lhs == rhs) { "Point non situé sur la courbe P-256" }
        val spec = ECPublicKeySpec(ECPoint(x, y), p256Params)
        return KeyFactory.getInstance("EC").generatePublic(spec) as ECPublicKey
    }

    /** Réservé aux tests de vecteurs déterministes (jamais utilisé pour une clé AndroidKeyStore). */
    fun importerClePriveeP256PourTest(sk32: ByteArray): PrivateKey {
        require(sk32.size == 32) { "Scalaire P-256 attendu sur 32 octets" }
        val s = BigInteger(1, sk32)
        require(s > BigInteger.ZERO && s < P256_ORDER) { "Scalaire P-256 hors bornes" }
        return KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(s, p256Params))
    }

    fun genererPaireEphemereP256(): KeyPair {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        return kpg.generateKeyPair()
    }

    private fun ecdhP256(clePrivee: PrivateKey, clePubliquePaire: PublicKey): ByteArray {
        // Ne pas fixer de fournisseur : JCA choisit automatiquement AndroidKeyStore sur API 31+
        // lorsque clePrivee provient du Keystore (PURPOSE_AGREE_KEY), ou Conscrypt/SunEC sinon.
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(clePrivee)
        ka.doPhase(clePubliquePaire, true)
        val dh = ka.generateSecret()
        require(dh.size == 32) { "Secret ECDH P-256 invalide : ${dh.size} octets" }
        return dh
    }

    private fun calculerNonce(baseNonce: ByteArray, seq: Long): ByteArray {
        require(seq >= 0L) { "Numéro de séquence négatif : $seq" }
        val nonce = baseNonce.copyOf()
        var s = seq
        var i = N_N - 1
        while (i >= 0 && s > 0L) {
            nonce[i] = ((nonce[i].toInt() and 0xFF) xor (s and 0xFFL).toInt()).toByte()
            s = s ushr 8
            i--
        }
        return nonce
    }

    data class EtatHoraireHpke(
        val keyScheduleContext: ByteArray,
        val secret: ByteArray,
        val key: ByteArray,
        val baseNonce: ByteArray,
        val exporterSecret: ByteArray,
    )

    class ContexteHpkeB(val etat: EtatHoraireHpke) {
        private var seq: Long = 0L
        private val cleSpec = SecretKeySpec(etat.key, "AES")

        fun sceller(aad: ByteArray, clair: ByteArray, seqForce: Long? = null): ByteArray {
            val numero = seqForce ?: seq++
            val nonce = calculerNonce(etat.baseNonce, numero)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, cleSpec, GCMParameterSpec(128, nonce))
            if (aad.isNotEmpty()) cipher.updateAAD(aad)
            return cipher.doFinal(clair)
        }

        fun ouvrir(aad: ByteArray, chiffre: ByteArray, seqForce: Long? = null): ByteArray {
            val numero = seqForce ?: seq++
            val nonce = calculerNonce(etat.baseNonce, numero)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, cleSpec, GCMParameterSpec(128, nonce))
            if (aad.isNotEmpty()) cipher.updateAAD(aad)
            return cipher.doFinal(chiffre)
        }

        fun exporterSecret(contexte: ByteArray, longueur: Int): ByteArray =
            labeledExpand(etat.exporterSecret, "sec", contexte, longueur, SUITE_ID_HPKE_AES256)
    }

    fun keyScheduleBaseB(sharedSecret: ByteArray, info: ByteArray): ContexteHpkeB {
        val pskIdHash = labeledExtract(VIDE, "psk_id_hash", VIDE, SUITE_ID_HPKE_AES256)
        val infoHash = labeledExtract(VIDE, "info_hash", info, SUITE_ID_HPKE_AES256)
        val keyScheduleContext = concat(byteArrayOf(MODE_BASE), pskIdHash, infoHash)
        val secret = labeledExtract(sharedSecret, "secret", VIDE, SUITE_ID_HPKE_AES256)
        val key = labeledExpand(secret, "key", keyScheduleContext, N_K, SUITE_ID_HPKE_AES256)
        val baseNonce = labeledExpand(secret, "base_nonce", keyScheduleContext, N_N, SUITE_ID_HPKE_AES256)
        val exporterSecret = labeledExpand(secret, "exp", keyScheduleContext, N_H, SUITE_ID_HPKE_AES256)
        return ContexteHpkeB(EtatHoraireHpke(keyScheduleContext, secret, key, baseNonce, exporterSecret))
    }

    data class ResultatSetupS(val enc: ByteArray, val sharedSecret: ByteArray, val contexte: ContexteHpkeB)
    data class ResultatSetupR(val sharedSecret: ByteArray, val contexte: ContexteHpkeB)
    data class EnveloppeHpke(val enc: ByteArray, val chiffre: ByteArray)

    fun setupBaseSB(
        pkDestinataire65: ByteArray,
        info: ByteArray,
        paireEphemere: KeyPair = genererPaireEphemereP256(),
    ): ResultatSetupS {
        val pkR = importerClePubliqueP256(pkDestinataire65)
        val enc = exporterClePubliqueP256(paireEphemere.public)
        val dh = ecdhP256(paireEphemere.private, pkR)
        val sharedSecret = extractAndExpand(dh, concat(enc, pkDestinataire65))
        val contexte = keyScheduleBaseB(sharedSecret, info)
        return ResultatSetupS(enc, sharedSecret, contexte)
    }

    fun setupBaseRB(
        enc: ByteArray,
        clePriveeDestinataire: PrivateKey,
        pkDestinataire65: ByteArray,
        info: ByteArray,
    ): ResultatSetupR {
        val pkE = importerClePubliqueP256(enc)
        val dh = ecdhP256(clePriveeDestinataire, pkE)
        val sharedSecret = extractAndExpand(dh, concat(enc, pkDestinataire65))
        val contexte = keyScheduleBaseB(sharedSecret, info)
        return ResultatSetupR(sharedSecret, contexte)
    }

    fun scellerEnveloppeB(
        pkDestinataire65: ByteArray,
        info: ByteArray,
        clair: ByteArray,
        aad: ByteArray = VIDE,
    ): EnveloppeHpke {
        val res = setupBaseSB(pkDestinataire65, info)
        val ct = res.contexte.sceller(aad, clair)
        return EnveloppeHpke(res.enc, ct)
    }

    fun ouvrirEnveloppeB(
        clePriveeDestinataire: PrivateKey,
        pkDestinataire65: ByteArray,
        enc: ByteArray,
        info: ByteArray,
        chiffre: ByteArray,
        aad: ByteArray = VIDE,
    ): ByteArray {
        val res = setupBaseRB(enc, clePriveeDestinataire, pkDestinataire65, info)
        return res.contexte.ouvrir(aad, chiffre)
    }
}
