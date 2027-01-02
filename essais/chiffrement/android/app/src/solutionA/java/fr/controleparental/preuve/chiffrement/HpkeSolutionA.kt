package fr.controleparental.preuve.chiffrement

import com.google.crypto.tink.HybridDecrypt
import com.google.crypto.tink.HybridEncrypt
import com.google.crypto.tink.InsecureSecretKeyAccess
import com.google.crypto.tink.KeysetHandle
import com.google.crypto.tink.RegistryConfiguration
import com.google.crypto.tink.hybrid.HpkeParameters
import com.google.crypto.tink.hybrid.HpkePrivateKey
import com.google.crypto.tink.hybrid.HpkePublicKey
import com.google.crypto.tink.hybrid.HybridConfig
import com.google.crypto.tink.util.Bytes
import com.google.crypto.tink.util.SecretBytes

/**
 * Solution A : bibliothèque HPKE maintenue côté Android (`tink-android:1.17.0`).
 *
 * Limite structurelle prouvée par le code ci-dessous :
 * - `HpkePrivateKey.create` exige le scalaire privé brut (`SecretBytes` via `InsecureSecretKeyAccess`),
 *   il ne peut PAS recevoir un handle non extractible `AndroidKeyStore` (`PURPOSE_AGREE_KEY`).
 * - L'API publique `HybridEncrypt` / `HybridDecrypt` fixe `aad` à vide (seul `info` est passé via `contextInfo`).
 */
object HpkeSolutionA {
    private val parametres: HpkeParameters by lazy {
        HybridConfig.register()
        HpkeParameters.builder()
            .setKemId(HpkeParameters.KemId.DHKEM_P256_HKDF_SHA256)
            .setKdfId(HpkeParameters.KdfId.HKDF_SHA256)
            .setAeadId(HpkeParameters.AeadId.AES_256_GCM)
            .setVariant(HpkeParameters.Variant.NO_PREFIX)
            .build()
    }

    /** Tink exige des octets bruts (`SecretBytes`), jamais une référence Keystore non extractible. */
    const val ACCEPTE_KEYSTORE_PURPOSE_AGREE_KEY: Boolean = false

    data class EnveloppeHpkeA(val enc: ByteArray, val chiffre: ByteArray)

    fun creerChiffreurA(pkDestinataire65: ByteArray): HybridEncrypt {
        val pubKey = HpkePublicKey.create(parametres, Bytes.copyFrom(pkDestinataire65), null)
        val handle = KeysetHandle.newBuilder()
            .addEntry(KeysetHandle.importKey(pubKey).withRandomId().makePrimary())
            .build()
        return handle.getPrimitive(RegistryConfiguration.get(), HybridEncrypt::class.java)
    }

    fun creerDechiffreurA(pkDestinataire65: ByteArray, skDestinataire32: ByteArray): HybridDecrypt {
        val pubKey = HpkePublicKey.create(parametres, Bytes.copyFrom(pkDestinataire65), null)
        val privKey = HpkePrivateKey.create(
            pubKey,
            SecretBytes.copyFrom(skDestinataire32, InsecureSecretKeyAccess.get()),
        )
        val handle = KeysetHandle.newBuilder()
            .addEntry(KeysetHandle.importKey(privKey).withRandomId().makePrimary())
            .build()
        return handle.getPrimitive(RegistryConfiguration.get(), HybridDecrypt::class.java)
    }

    fun scellerEnveloppeA(
        pkDestinataire65: ByteArray,
        info: ByteArray,
        clair: ByteArray,
    ): EnveloppeHpkeA {
        val brut = creerChiffreurA(pkDestinataire65).encrypt(clair, info)
        require(brut.size >= 65 + 16) { "Sortie Tink HPKE trop courte : ${brut.size}" }
        return EnveloppeHpkeA(
            enc = brut.copyOfRange(0, 65),
            chiffre = brut.copyOfRange(65, brut.size),
        )
    }

    fun ouvrirEnveloppeA(
        pkDestinataire65: ByteArray,
        skDestinataire32: ByteArray,
        enc65: ByteArray,
        info: ByteArray,
        chiffre: ByteArray,
    ): ByteArray {
        val concatene = ByteArray(enc65.size + chiffre.size)
        System.arraycopy(enc65, 0, concatene, 0, enc65.size)
        System.arraycopy(chiffre, 0, concatene, enc65.size, chiffre.size)
        return creerDechiffreurA(pkDestinataire65, skDestinataire32).decrypt(concatene, info)
    }
}
