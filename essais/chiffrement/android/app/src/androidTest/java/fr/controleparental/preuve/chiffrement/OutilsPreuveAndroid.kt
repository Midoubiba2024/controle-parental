package fr.controleparental.preuve.chiffrement

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import java.io.File

internal object OutilsPreuveAndroid {
    const val FICHIER_TEMOIN = "temoin-survie.json"
    const val FICHIER_RAPPORT_P1 = "rapport-phase1.json"
    const val FICHIER_RAPPORT_P2 = "rapport-phase2.json"
    const val FICHIER_RAPPORT_P3 = "rapport-phase3.json"
    const val FICHIER_VECTEUR_AW = "vecteur-android-vers-web.json"

    fun appContext(): Context = InstrumentationRegistry.getInstrumentation().targetContext

    fun lireAssetJson(nom: String): JSONObject {
        val testCtx = InstrumentationRegistry.getInstrumentation().context
        val texte = testCtx.assets.open(nom).bufferedReader(Charsets.UTF_8).use { it.readText() }
        return JSONObject(texte)
    }

    fun ecrireFichierJson(nom: String, json: JSONObject) {
        File(appContext().filesDir, nom).writeText(json.toString(2) + "\n", Charsets.UTF_8)
    }

    fun lireFichierJson(nom: String): JSONObject {
        val f = File(appContext().filesDir, nom)
        require(f.exists()) { "Fichier attendu absent : ${f.absolutePath}" }
        return JSONObject(f.readText(Charsets.UTF_8))
    }

    @Suppress("DEPRECATION")
    fun versionCodeCourant(): Long {
        val ctx = appContext()
        val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.PackageInfoFlags.of(0))
        } else {
            ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pi.longVersionCode
        } else {
            pi.versionCode.toLong()
        }
    }

    fun bootIdNoyau(): String = runCatching {
        File("/proc/sys/kernel/random/boot_id").readText(Charsets.UTF_8).trim()
    }.getOrElse { "indisponible" }

    fun verifierSurvieCles(phase: String): JSONObject {
        val ctx = appContext()
        val stockage = StockageClesAndroid(ctx)
        val temoin = lireFichierJson(FICHIER_TEMOIN)

        val ecdh = stockage.rouvrirCleEcdh()
        val ecdsa = stockage.rouvrirCleEcdsa()
        val empreinteEcdh = FormatBinaire.octetsVersHex(MessageriePreuve.sha256(ecdh.pk65))
        val empreinteEcdsa = FormatBinaire.octetsVersHex(MessageriePreuve.sha256(ecdsa.pk65))

        val memeCleEcdh = empreinteEcdh == temoin.getString("empreinte_ecdh_hex")
        val memeCleEcdsa = empreinteEcdsa == temoin.getString("empreinte_ecdsa_hex")
        require(memeCleEcdh) { "$phase : empreinte ECDH changée ($empreinteEcdh)" }
        require(memeCleEcdsa) { "$phase : empreinte ECDSA changée ($empreinteEcdsa)" }

        // Rouvrir l'enveloppe HPKE scellée en Phase 1 avec la clé persistante
        val info = FormatBinaire.hexVersOctets(temoin.getString("info_hex"))
        val enc = FormatBinaire.hexVersOctets(temoin.getString("enc_hex"))
        val ct = FormatBinaire.hexVersOctets(temoin.getString("chiffre_hex"))
        val cleEpoque = HpkeSolutionB.ouvrirEnveloppeB(ecdh.privateKey, ecdh.pk65, enc, info, ct)
        val cleEpoqueIdentique = FormatBinaire.octetsVersHex(cleEpoque) == temoin.getString("cle_epoque_hex")
        require(cleEpoqueIdentique) { "$phase : clé d'époque déchiffrée différente" }

        // Ouvrir le message signé de Phase 1 avec la clé publique persistante
        val paquet = FormatBinaire.hexVersOctets(temoin.getString("paquet_message_hex"))
        val ouvert = MessageriePreuve.dechiffrerEtVerifierMessage(
            cleEpoque,
            ecdsa.publicKey,
            paquet,
            MessageriePreuve.ContexteAttenduMessage(
                familleUuid = temoin.getString("famille_uuid"),
                enfantUuid = temoin.getString("enfant_uuid"),
                epoque = 1L,
                empreinteRegistre = FormatBinaire.hexVersOctets(temoin.getString("empreinte_registre_hex")),
                signataire = MessageriePreuve.SignataireApprouve(
                    auteurId = "enfant-lea-durand",
                    role = "enfant",
                    installation = "inst-android-survie",
                    appairageUuid = "20000000-0000-4000-8000-000000000002",
                ),
            ),
        )
        require(ouvert.texte == temoin.getString("texte_temoin")) { "$phase : texte témoin différent" }

        // Signer un nouveau défi avec la clé ECDSA relue et le vérifier avec la clé publique de Phase 1
        val nouveauMsg = MessageriePreuve.chiffrerMessage(
            cleEpoque,
            ecdsa.privateKey,
            ouvert.entete.copy(messageUuid = "50000000-0000-4000-8000-000000000005"),
            "Défi signé après $phase",
        )
        val pkEcdsaPhase1 = HpkeSolutionB.importerClePubliqueP256(
            FormatBinaire.hexVersOctets(temoin.getString("pk_ecdsa_hex")),
        )
        val verifDefi = MessageriePreuve.dechiffrerEtVerifierMessage(
            cleEpoque,
            pkEcdsaPhase1,
            nouveauMsg.paquetOctets,
            MessageriePreuve.ContexteAttenduMessage(
                familleUuid = temoin.getString("famille_uuid"),
                enfantUuid = temoin.getString("enfant_uuid"),
                epoque = 1L,
                empreinteRegistre = FormatBinaire.hexVersOctets(temoin.getString("empreinte_registre_hex")),
                signataire = MessageriePreuve.SignataireApprouve(
                    auteurId = "enfant-lea-durand",
                    role = "enfant",
                    installation = "inst-android-survie",
                    appairageUuid = "20000000-0000-4000-8000-000000000002",
                ),
            ),
        )
        require(verifDefi.texte == "Défi signé après $phase")

        return JSONObject().apply {
            put("phase", phase)
            put("statut", "VERT")
            put("api_level", Build.VERSION.SDK_INT)
            put("version_code", versionCodeCourant())
            put("boot_id", bootIdNoyau())
            put("mode_ecdh", ecdh.modeEcdh)
            put("ecdh_non_extractible", ecdh.nonExtractible)
            put("ecdh_encoded_null", ecdh.encodedNull)
            put("ecdsa_encoded_null", ecdsa.encodedNull)
            put("meme_cle_ecdh", memeCleEcdh)
            put("meme_cle_ecdsa", memeCleEcdsa)
            put("enveloppe_phase1_ouverte", cleEpoqueIdentique)
            put("message_phase1_verifie", true)
            put("nouvelle_signature_verifiee", true)
        }
    }
}
