package fr.controleparental.child.data

import android.security.keystore.KeyGenParameterSpec
import java.io.InputStream
import java.io.OutputStream
import java.security.Key
import java.security.KeyStoreSpi
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.util.Collections
import java.util.Date
import java.util.Enumeration
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.KeyGenerator
import javax.crypto.KeyGeneratorSpi
import javax.crypto.SecretKey

/**
 * LOT 38 — Coffre à clés d'Android pour les essais JVM. Robolectric ne fournit pas
 * « AndroidKeyStore », dont le magasin chiffré de l'application (SupervisionStore) a besoin :
 * sans lui, aucun essai ne pouvait utiliser le vrai magasin. Clés en mémoire seulement.
 */
object CoffreDEssai {
    private const val NOM = "AndroidKeyStore"
    internal val cles = ConcurrentHashMap<String, Key>()

    /** Un coffre par version d'Android essayée (Robolectric recharge toutes les classes). */
    fun installer() {
        if (Security.getProvider(NOM)?.javaClass == Fournisseur::class.java) return
        Security.removeProvider(NOM)
        Security.addProvider(Fournisseur())
    }

    private class Fournisseur : Provider(NOM, 1.0, "Coffre d'essai") {
        init {
            putService(object : Service(this, "KeyStore", NOM, Coffre::class.java.name, null, null) {
                override fun newInstance(p: Any?): Any = Coffre()
            })
            putService(object : Service(this, "KeyGenerator", "AES", GenerateurAes::class.java.name, null, null) {
                override fun newInstance(p: Any?): Any = GenerateurAes()
            })
        }
    }

    private class GenerateurAes : KeyGeneratorSpi() {
        private var nom: String? = null
        override fun engineInit(random: SecureRandom?) = Unit
        override fun engineInit(params: AlgorithmParameterSpec?, random: SecureRandom?) {
            nom = (params as KeyGenParameterSpec).keystoreAlias
        }
        override fun engineInit(keysize: Int, random: SecureRandom?) = Unit
        override fun engineGenerateKey(): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { cle -> nom?.let { cles[it] = cle } }
    }

    private class Coffre : KeyStoreSpi() {
        override fun engineGetKey(alias: String, password: CharArray?): Key? = cles[alias]
        override fun engineContainsAlias(alias: String): Boolean = cles.containsKey(alias)
        override fun engineIsKeyEntry(alias: String): Boolean = cles.containsKey(alias)
        override fun engineAliases(): Enumeration<String> = Collections.enumeration(cles.keys)
        override fun engineSize(): Int = cles.size
        override fun engineDeleteEntry(alias: String) { cles.remove(alias) }
        override fun engineSetKeyEntry(alias: String, key: Key, password: CharArray?, chain: Array<out Certificate>?) { cles[alias] = key }
        override fun engineSetKeyEntry(alias: String, key: ByteArray?, chain: Array<out Certificate>?) = Unit
        override fun engineSetCertificateEntry(alias: String, cert: Certificate?) = Unit
        override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null
        override fun engineGetCertificate(alias: String): Certificate? = null
        override fun engineGetCreationDate(alias: String): Date? = null
        override fun engineIsCertificateEntry(alias: String): Boolean = false
        override fun engineGetCertificateAlias(cert: Certificate?): String? = null
        override fun engineStore(stream: OutputStream?, password: CharArray?) = Unit
        override fun engineLoad(stream: InputStream?, password: CharArray?) = Unit
    }
}
