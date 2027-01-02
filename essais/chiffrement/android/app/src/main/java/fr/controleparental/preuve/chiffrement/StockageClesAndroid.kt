package fr.controleparental.preuve.chiffrement

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.io.File
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.PublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Gestion persistante des clés Android (docs/32 § 2) :
 * - Ni biométrie ni verrouillage d'écran exigés (`setUserAuthenticationRequired(false)`),
 *   pour survivre à un changement de code, à une mise à jour (`adb install -r`) et à un redémarrage.
 * - À partir de l'API 31 (Android 12+) : clé ECDH P-256 directement dans AndroidKeyStore avec
 *   `PURPOSE_AGREE_KEY` (non extractible : `privateKey.encoded == null`).
 * - Avant l'API 31 (API 26 à 30) : clé ECDH P-256 logicielle chiffrée au repos par une clé
 *   AES-256-GCM du Keystore (IV aléatoire 96 bits généré par le Keystore à chaque écriture).
 *   Cette clé logicielle passe en mémoire et N'EST PAS non extractible : `ecdhNonExtractible = false`.
 * - Sur toutes les API (26 à 36) : clé de signature ECDSA P-256 dans AndroidKeyStore (`PURPOSE_SIGN`).
 */
class StockageClesAndroid(private val context: Context) {
    companion object {
        private const val PROVIDER = "AndroidKeyStore"
        private const val ALIAS_ECDH_KEYSTORE = "preuve_ecdh_p256_v1"
        private const val ALIAS_AES_WRAP = "preuve_wrap_aes256_v1"
        private const val ALIAS_ECDSA_SIGN = "preuve_ecdsa_p256_v1"
        private const val FICHIER_ECDH_ENVELOPPEE = "ecdh_logicielle_chiffree_v1.bin"
        private val AAD_WRAP_PREFIX = "CP1-ECDH-WRAP-V1:".toByteArray(Charsets.US_ASCII)
    }

    data class InfoClesAndroid(
        val apiLevel: Int,
        val modeEcdh: String,
        val ecdhNonExtractible: Boolean,
        val ecdhEncodedNull: Boolean,
        val ecdhKeyInfoSecurite: String,
        val ecdsaNonExtractible: Boolean,
        val ecdsaEncodedNull: Boolean,
        val pkEcdh65: ByteArray,
        val pkEcdsa65: ByteArray,
        val empreinteEcdhHex: String,
        val empreinteEcdsaHex: String,
    )

    data class HandleEcdh(
        val privateKey: PrivateKey,
        val pk65: ByteArray,
        val modeEcdh: String,
        val nonExtractible: Boolean,
        val encodedNull: Boolean,
        val keyInfoSecurite: String,
    )

    data class HandleEcdsa(
        val privateKey: PrivateKey,
        val publicKey: PublicKey,
        val pk65: ByteArray,
        val encodedNull: Boolean,
    )

    private fun keyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

    fun reinitialiserPourPhase1() {
        val ks = keyStore()
        listOf(ALIAS_ECDH_KEYSTORE, ALIAS_AES_WRAP, ALIAS_ECDSA_SIGN).forEach { alias ->
            if (ks.containsAlias(alias)) ks.deleteEntry(alias)
        }
        File(context.filesDir, FICHIER_ECDH_ENVELOPPEE).delete()
    }

    fun creerClesPersistantes(): InfoClesAndroid {
        val ecdsa = creerCleSignatureKeyStore()
        val ecdh = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            creerCleEcdhKeyStoreApi31Plus()
        } else {
            creerCleEcdhLogicielleChiffreeApi26A30()
        }
        return InfoClesAndroid(
            apiLevel = Build.VERSION.SDK_INT,
            modeEcdh = ecdh.modeEcdh,
            ecdhNonExtractible = ecdh.nonExtractible,
            ecdhEncodedNull = ecdh.encodedNull,
            ecdhKeyInfoSecurite = ecdh.keyInfoSecurite,
            ecdsaNonExtractible = ecdsa.encodedNull,
            ecdsaEncodedNull = ecdsa.encodedNull,
            pkEcdh65 = ecdh.pk65,
            pkEcdsa65 = ecdsa.pk65,
            empreinteEcdhHex = FormatBinaire.octetsVersHex(MessageriePreuve.sha256(ecdh.pk65)),
            empreinteEcdsaHex = FormatBinaire.octetsVersHex(MessageriePreuve.sha256(ecdsa.pk65)),
        )
    }

    fun rouvrirCleEcdh(): HandleEcdh = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        chargerCleEcdhKeyStoreApi31Plus()
    } else {
        chargerCleEcdhLogicielleApi26A30()
    }

    fun rouvrirCleEcdsa(): HandleEcdsa {
        val ks = keyStore()
        val entry = ks.getEntry(ALIAS_ECDSA_SIGN, null) as? KeyStore.PrivateKeyEntry
            ?: throw IllegalStateException("Clé ECDSA absente du Keystore")
        val pk65 = HpkeSolutionB.exporterClePubliqueP256(entry.certificate.publicKey)
        return HandleEcdsa(
            privateKey = entry.privateKey,
            publicKey = entry.certificate.publicKey,
            pk65 = pk65,
            encodedNull = entry.privateKey.encoded == null,
        )
    }

    private fun creerCleSignatureKeyStore(): HandleEcdsa {
        val spec = KeyGenParameterSpec.Builder(ALIAS_ECDSA_SIGN, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(false)
            .build()
        val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER)
        kpg.initialize(spec)
        kpg.generateKeyPair()
        return rouvrirCleEcdsa()
    }

    private fun creerCleEcdhKeyStoreApi31Plus(): HandleEcdh {
        check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        val spec = KeyGenParameterSpec.Builder(ALIAS_ECDH_KEYSTORE, KeyProperties.PURPOSE_AGREE_KEY)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setUserAuthenticationRequired(false)
            .build()
        val kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER)
        kpg.initialize(spec)
        kpg.generateKeyPair()
        return chargerCleEcdhKeyStoreApi31Plus()
    }

    private fun chargerCleEcdhKeyStoreApi31Plus(): HandleEcdh {
        val ks = keyStore()
        val entry = ks.getEntry(ALIAS_ECDH_KEYSTORE, null) as? KeyStore.PrivateKeyEntry
            ?: throw IllegalStateException("Clé ECDH absente d'AndroidKeyStore")
        val priv = entry.privateKey
        val pk65 = HpkeSolutionB.exporterClePubliqueP256(entry.certificate.publicKey)
        val encodedNull = priv.encoded == null
        require(encodedNull) { "Une clé AndroidKeyStore PURPOSE_AGREE_KEY doit avoir encoded == null" }
        val infoSecu = decrireSecuriteKeyInfo(priv)
        return HandleEcdh(
            privateKey = priv,
            pk65 = pk65,
            modeEcdh = "android_keystore_purpose_agree_key",
            nonExtractible = true,
            encodedNull = encodedNull,
            keyInfoSecurite = infoSecu,
        )
    }

    private fun creerCleEcdhLogicielleChiffreeApi26A30(): HandleEcdh {
        // 1. Clé AES-256-GCM dans AndroidKeyStore (sans biométrie ni verrouillage exigés)
        val specAes = KeyGenParameterSpec.Builder(
            ALIAS_AES_WRAP,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .setUserAuthenticationRequired(false)
            .build()
        val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
        kg.init(specAes)
        val cleWrap = kg.generateKey()

        // 2. Clé ECDH P-256 logicielle (honnêtement NON non-extractible car passe en RAM)
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        val paire = kpg.generateKeyPair()
        val pk65 = HpkeSolutionB.exporterClePubliqueP256(paire.public)
        val pkcs8 = paire.private.encoded
            ?: throw IllegalStateException("Clé logicielle P-256 sans encodage PKCS#8")

        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            // Laisser AndroidKeyStore tirer un IV aléatoire neuf de 96 bits à chaque écriture
            cipher.init(Cipher.ENCRYPT_MODE, cleWrap)
            val iv = cipher.iv
            require(iv.size == 12) { "IV Keystore attendu sur 12 octets, reçu ${iv.size}" }
            val aad = aadWrap(pk65)
            cipher.updateAAD(aad)
            val ct = cipher.doFinal(pkcs8)

            val w = FormatBinaire.EcrivainBinaire()
            w.octetsFixes(pk65, 65).octetsFixes(iv, 12).octets(ct)
            File(context.filesDir, FICHIER_ECDH_ENVELOPPEE).writeBytes(w.terminer())
        } finally {
            pkcs8.fill(0)
        }
        return chargerCleEcdhLogicielleApi26A30()
    }

    private fun chargerCleEcdhLogicielleApi26A30(): HandleEcdh {
        val ks = keyStore()
        val cleWrap = ks.getKey(ALIAS_AES_WRAP, null) as? SecretKey
            ?: throw IllegalStateException("Clé AES de chiffrement absente d'AndroidKeyStore")
        val fichier = File(context.filesDir, FICHIER_ECDH_ENVELOPPEE)
        require(fichier.exists()) { "Fichier de clé ECDH enveloppée absent : ${fichier.name}" }
        val r = FormatBinaire.LecteurBinaire(fichier.readBytes())
        val pk65 = r.octetsFixes(65)
        val iv12 = r.octetsFixes(12)
        val ct = r.octets()
        r.verifierFin()

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, cleWrap, GCMParameterSpec(128, iv12))
        cipher.updateAAD(aadWrap(pk65))
        val pkcs8 = cipher.doFinal(ct)
        try {
            val priv = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(pkcs8))
            return HandleEcdh(
                privateKey = priv,
                pk65 = pk65,
                modeEcdh = "logiciel_chiffre_aes_keystore",
                nonExtractible = false, // Honnête : clé logicielle déchiffrée en mémoire vive
                encodedNull = priv.encoded == null,
                keyInfoSecurite = "cle_logicielle_protegee_au_repos_par_keystore_aes256gcm",
            )
        } finally {
            pkcs8.fill(0)
        }
    }

    private fun aadWrap(pk65: ByteArray): ByteArray {
        val out = ByteArray(AAD_WRAP_PREFIX.size + pk65.size)
        System.arraycopy(AAD_WRAP_PREFIX, 0, out, 0, AAD_WRAP_PREFIX.size)
        System.arraycopy(pk65, 0, out, AAD_WRAP_PREFIX.size, pk65.size)
        return out
    }

    @Suppress("DEPRECATION")
    private fun decrireSecuriteKeyInfo(priv: PrivateKey): String = runCatching {
        val factory = KeyFactory.getInstance(priv.algorithm, PROVIDER)
        val info = factory.getKeySpec(priv, KeyInfo::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val niveau = when (info.securityLevel) {
                KeyProperties.SECURITY_LEVEL_STRONGBOX -> "STRONGBOX"
                KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "TRUSTED_ENVIRONMENT"
                KeyProperties.SECURITY_LEVEL_SOFTWARE -> "SOFTWARE_KEYMINT"
                KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE -> "UNKNOWN_SECURE"
                else -> "UNKNOWN(${info.securityLevel})"
            }
            "securityLevel=$niveau,insideSecureHardware=${info.isInsideSecureHardware},userAuthRequired=${info.isUserAuthenticationRequired}"
        } else {
            "insideSecureHardware=${info.isInsideSecureHardware},userAuthRequired=${info.isUserAuthenticationRequired}"
        }
    }.getOrElse { "indisponible:${it.javaClass.simpleName}" }
}
