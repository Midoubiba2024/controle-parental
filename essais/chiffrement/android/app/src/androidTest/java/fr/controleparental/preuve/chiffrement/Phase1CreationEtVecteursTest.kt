package fr.controleparental.preuve.chiffrement

import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.math.BigInteger
import java.security.KeyPair

/**
 * Phase 1 sur émulateur réel (API 26, 30, 34, 36), APK v1 :
 * 1. Vecteurs officiels RFC 9180 sur le fournisseur JCA réel d'Android
 * 2. Vecteurs croisés Web -> Android (et refus 1 octet / mauvais destinataire / mauvais contexte)
 * 3. Production d'un vecteur authentique Android -> Web
 * 4. Création des clés persistantes (API 31+ PURPOSE_AGREE_KEY, API 26-30 AES-wrap logiciel)
 * 5. Mesures réelles : HPKE A vs B, message texte, vidéo 20 Mio (80 blocs x 256 Kio, IV aléatoire)
 */
@RunWith(AndroidJUnit4::class)
class Phase1CreationEtVecteursTest {
    private fun doitRefuser(nom: String, fn: () -> Unit) {
        try {
            fn()
            fail("Refus attendu : $nom")
        } catch (_: Exception) {
            // Attendu
        }
    }

    @Test
    fun executerPhase1() {
        val ctx = OutilsPreuveAndroid.appContext()
        assertEquals("Phase 1 doit tourner sur APK versionCode=1", 1L, OutilsPreuveAndroid.versionCodeCourant())

        // 1. Vecteurs OFFICIELS RFC 9180 sur Android réel
        val rfcJson = OutilsPreuveAndroid.lireAssetJson("rfc9180-p256-aes256gcm.json")
        val v = rfcJson.getJSONObject("p256_hkdfsha256_aes256gcm_base")
        val pkRm = FormatBinaire.hexVersOctets(v.getString("pkRm"))
        val pkEm = FormatBinaire.hexVersOctets(v.getString("pkEm"))
        val skRm = FormatBinaire.hexVersOctets(v.getString("skRm"))
        val skEm = FormatBinaire.hexVersOctets(v.getString("skEm"))
        val infoRfc = FormatBinaire.hexVersOctets(v.getString("info"))
        val paireE = KeyPair(HpkeSolutionB.importerClePubliqueP256(pkEm), HpkeSolutionB.importerClePriveeP256PourTest(skEm))
        val privR = HpkeSolutionB.importerClePriveeP256PourTest(skRm)

        val resS = HpkeSolutionB.setupBaseSB(pkRm, infoRfc, paireE)
        assertEquals(v.getString("enc"), FormatBinaire.octetsVersHex(resS.enc))
        assertEquals(v.getString("shared_secret"), FormatBinaire.octetsVersHex(resS.sharedSecret))
        assertEquals(v.getString("key"), FormatBinaire.octetsVersHex(resS.contexte.etat.key))
        assertEquals(v.getString("base_nonce"), FormatBinaire.octetsVersHex(resS.contexte.etat.baseNonce))

        val resR = HpkeSolutionB.setupBaseRB(FormatBinaire.hexVersOctets(v.getString("enc")), privR, pkRm, infoRfc)
        val encs = v.getJSONArray("encryptions")
        for (i in 0 until encs.length()) {
            val e = encs.getJSONObject(i)
            val seq = e.getLong("seq")
            val aad = FormatBinaire.hexVersOctets(e.getString("aad"))
            val ct = FormatBinaire.hexVersOctets(e.getString("ct"))
            val pt = FormatBinaire.hexVersOctets(e.getString("pt"))
            assertEquals(e.getString("ct"), FormatBinaire.octetsVersHex(resS.contexte.sceller(aad, pt, seq)))
            assertEquals(e.getString("pt"), FormatBinaire.octetsVersHex(resR.contexte.ouvrir(aad, ct, seq)))
        }
        val exports = v.getJSONArray("exports")
        for (i in 0 until exports.length()) {
            val ex = exports.getJSONObject(i)
            val expVal = resR.contexte.exporterSecret(
                FormatBinaire.hexVersOctets(ex.getString("exporter_context")),
                ex.getInt("L"),
            )
            assertEquals(ex.getString("exported_value"), FormatBinaire.octetsVersHex(expVal))
        }

        // 2. Vecteurs croisés figés Web -> Android (et refus)
        val croises = OutilsPreuveAndroid.lireAssetJson("croises-web-android.json")
        val wa = croises.getJSONObject("web_vers_android")
        val waCtx = wa.getJSONObject("contexte")
        val waDest = wa.getJSONObject("destinataire_ecdh")
        val waAuteur = wa.getJSONObject("auteur_ecdsa")
        val waEnv = wa.getJSONObject("enveloppe")
        val waMsg = wa.getJSONObject("message")

        val waPkR65 = FormatBinaire.hexVersOctets(waDest.getString("pk_hex"))
        val waSkR32 = FormatBinaire.hexVersOctets(waDest.getString("sk_hex"))
        val waPrivR = HpkeSolutionB.importerClePriveeP256PourTest(waSkR32)
        val waInfo = FormatBinaire.hexVersOctets(waEnv.getString("info_hex"))
        val waEnc = FormatBinaire.hexVersOctets(waEnv.getString("enc_hex"))
        val waCt = FormatBinaire.hexVersOctets(waEnv.getString("chiffre_hex"))

        val waCleA = HpkeSolutionA.ouvrirEnveloppeA(waPkR65, waSkR32, waEnc, waInfo, waCt)
        val waCleB = HpkeSolutionB.ouvrirEnveloppeB(waPrivR, waPkR65, waEnc, waInfo, waCt)
        assertEquals(wa.getString("cle_epoque_hex"), FormatBinaire.octetsVersHex(waCleA))
        assertEquals(wa.getString("cle_epoque_hex"), FormatBinaire.octetsVersHex(waCleB))

        val waPkSig = HpkeSolutionB.importerClePubliqueP256(FormatBinaire.hexVersOctets(waAuteur.getString("pk_hex")))
        val waPaquet = FormatBinaire.hexVersOctets(waMsg.getString("paquet_hex"))
        val waAttendu = MessageriePreuve.ContexteAttenduMessage(
            familleUuid = waCtx.getString("famille_uuid"),
            enfantUuid = waCtx.getString("enfant_uuid"),
            epoque = waCtx.getLong("epoque"),
            empreinteRegistre = FormatBinaire.hexVersOctets(waCtx.getString("empreinte_registre_hex")),
            signataire = MessageriePreuve.SignataireApprouve(
                auteurId = waCtx.getString("auteur_id"),
                role = waCtx.getString("role_auteur"),
                installation = waCtx.getString("installation_signataire"),
                appairageUuid = waCtx.optString("appairage_uuid").ifEmpty { null },
            ),
        )
        val waOuvert = MessageriePreuve.dechiffrerEtVerifierMessage(waCleB, waPkSig, waPaquet, waAttendu)
        assertEquals(waMsg.getString("texte_clair"), waOuvert.texte)

        // Cas de refus sur l'enveloppe Web -> Android et le message
        val ctMod = waCt.copyOf().also { it[0] = (it[0].toInt() xor 0x01).toByte() }
        val infoMod = waInfo.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 0x01).toByte() }
        val autre = HpkeSolutionB.genererPaireEphemereP256()
        val autrePk65 = HpkeSolutionB.exporterClePubliqueP256(autre.public)
        val paquetMod = waPaquet.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 0x01).toByte() }

        doitRefuser("A octet changé") { HpkeSolutionA.ouvrirEnveloppeA(waPkR65, waSkR32, waEnc, waInfo, ctMod) }
        doitRefuser("B octet changé") { HpkeSolutionB.ouvrirEnveloppeB(waPrivR, waPkR65, waEnc, waInfo, ctMod) }
        doitRefuser("B mauvais destinataire") { HpkeSolutionB.ouvrirEnveloppeB(autre.private, autrePk65, waEnc, waInfo, waCt) }
        doitRefuser("A mauvais contexte") { HpkeSolutionA.ouvrirEnveloppeA(waPkR65, waSkR32, waEnc, infoMod, waCt) }
        doitRefuser("B mauvais contexte") { HpkeSolutionB.ouvrirEnveloppeB(waPrivR, waPkR65, waEnc, infoMod, waCt) }
        doitRefuser("Message octet changé") { MessageriePreuve.dechiffrerEtVerifierMessage(waCleB, waPkSig, paquetMod, waAttendu) }
        doitRefuser("Message mauvais enfant") {
            MessageriePreuve.dechiffrerEtVerifierMessage(
                waCleB,
                waPkSig,
                waPaquet,
                waAttendu.copy(enfantUuid = "ffffffff-ffff-4fff-8fff-ffffffffffff"),
            )
        }

        // 3. Créer les clés persistantes Android (API 31+ PURPOSE_AGREE_KEY, API 26-30 logiciel chiffré par AES Keystore)
        val stockage = StockageClesAndroid(ctx)
        stockage.reinitialiserPourPhase1()
        val infoCles = stockage.creerClesPersistantes()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            assertEquals("android_keystore_purpose_agree_key", infoCles.modeEcdh)
            assertTrue(infoCles.ecdhNonExtractible)
            assertTrue(infoCles.ecdhEncodedNull)
        } else {
            assertEquals("logiciel_chiffre_aes_keystore", infoCles.modeEcdh)
            assertFalse("Avant API 31, la clé ECDH ne doit PAS être présentée comme non extractible", infoCles.ecdhNonExtractible)
        }
        assertTrue("Clé ECDSA Keystore doit avoir encoded == null", infoCles.ecdsaEncodedNull)

        // Produire un vecteur authentique Android -> Web (à figer ensuite dans le dépôt et vérifier dans Chromium/WebKit)
        val awTemplate = croises.getJSONObject("android_vers_web")
        val awCtx = awTemplate.getJSONObject("contexte")
        val awDest = awTemplate.getJSONObject("destinataire_ecdh")
        val awDestPk65 = FormatBinaire.hexVersOctets(awDest.getString("pk_hex"))
        val awCleEpoque = FormatBinaire.hexVersOctets(awTemplate.getString("cle_epoque_hex"))
        val awEmpreinteReg = FormatBinaire.hexVersOctets(awCtx.getString("empreinte_registre_hex"))
        val awInfo = FormatBinaire.encoderInfoEnveloppe(
            FormatBinaire.ContexteEnveloppe(
                familleUuid = awCtx.getString("famille_uuid"),
                enfantUuid = awCtx.getString("enfant_uuid"),
                epoque = awCtx.getLong("epoque"),
                empreinteRegistre = awEmpreinteReg,
                emetteurId = awCtx.getString("emetteur_id"),
                destinataireId = awCtx.getString("destinataire_id"),
                roleDestinataire = awCtx.getString("role_destinataire"),
                empreinteCleDestinataire = MessageriePreuve.sha256(awDestPk65),
            ),
        )
        val awEnvProduit = HpkeSolutionB.scellerEnveloppeB(awDestPk65, awInfo, awCleEpoque)
        val handleEcdsa = stockage.rouvrirCleEcdsa()
        val awTexte = "D'accord maman ! J'ai fini mes exercices de maths ✏️ (signé Android Keystore API ${Build.VERSION.SDK_INT})"
        val awMsgProduit = MessageriePreuve.chiffrerMessage(
            cleEpoque32 = awCleEpoque,
            cleSignaturePrivee = handleEcdsa.privateKey,
            enteteSansSel = FormatBinaire.EnteteMessage(
                familleUuid = awCtx.getString("famille_uuid"),
                enfantUuid = awCtx.getString("enfant_uuid"),
                epoque = awCtx.getLong("epoque"),
                empreinteRegistre = awEmpreinteReg,
                roleAuteur = "enfant",
                auteurId = "enfant-lea-durand",
                installationSignataire = "inst-android-api${Build.VERSION.SDK_INT}",
                appairageUuid = "20000000-0000-4000-8000-000000000002",
                messageUuid = "30000000-0000-4000-8000-000000000003",
                reponseAUuid = "10000000-0000-4000-8000-000000000001",
                piecesUuids = emptyList(),
                referenceAffichageUuid = null,
                sel = ByteArray(32),
            ),
            texteClair = awTexte,
        )
        val vecteurAndroidVersWeb = JSONObject().apply {
            put("produit_par", "android (émulateur API ${Build.VERSION.SDK_INT}, Keystore ECDSA + HpkeSolutionB)")
            put("contexte", awCtx)
            put("destinataire_ecdh", awDest)
            put("auteur_ecdsa", JSONObject().put("pk_hex", FormatBinaire.octetsVersHex(handleEcdsa.pk65)))
            put("cle_epoque_hex", FormatBinaire.octetsVersHex(awCleEpoque))
            put(
                "enveloppe",
                JSONObject()
                    .put("info_hex", FormatBinaire.octetsVersHex(awInfo))
                    .put("enc_hex", FormatBinaire.octetsVersHex(awEnvProduit.enc))
                    .put("chiffre_hex", FormatBinaire.octetsVersHex(awEnvProduit.chiffre)),
            )
            put(
                "message",
                JSONObject()
                    .put("texte_clair", awTexte)
                    .put("iv_hex", FormatBinaire.octetsVersHex(awMsgProduit.iv12))
                    .put("entete_hex", FormatBinaire.octetsVersHex(awMsgProduit.enteteOctets))
                    .put("paquet_hex", FormatBinaire.octetsVersHex(awMsgProduit.paquetOctets)),
            )
        }
        OutilsPreuveAndroid.ecrireFichierJson(OutilsPreuveAndroid.FICHIER_VECTEUR_AW, vecteurAndroidVersWeb)

        // 4. Sceller un témoin pour Phase 2 (adb install -r) et Phase 3 (adb reboot)
        val familleUuid = "11111111-2222-4333-8444-555555555555"
        val enfantUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
        val empreinteRegistre = ByteArray(32) { 0x6B }
        val cleEpoqueTemoin = MessageriePreuve.aleatoire(32)
        val infoTemoin = FormatBinaire.encoderInfoEnveloppe(
            FormatBinaire.ContexteEnveloppe(
                familleUuid = familleUuid,
                enfantUuid = enfantUuid,
                epoque = 1L,
                empreinteRegistre = empreinteRegistre,
                emetteurId = "parent-maman-durand",
                destinataireId = "enfant-lea-durand",
                roleDestinataire = "enfant",
                empreinteCleDestinataire = MessageriePreuve.sha256(infoCles.pkEcdh65),
            ),
        )
        val envTemoin = HpkeSolutionB.scellerEnveloppeB(infoCles.pkEcdh65, infoTemoin, cleEpoqueTemoin)
        val handleEcdh = stockage.rouvrirCleEcdh()
        val cleVerif = HpkeSolutionB.ouvrirEnveloppeB(
            handleEcdh.privateKey,
            handleEcdh.pk65,
            envTemoin.enc,
            infoTemoin,
            envTemoin.chiffre,
        )
        assertArrayEquals(cleEpoqueTemoin, cleVerif)

        val texteTemoin = "Message témoin créé en Phase 1 sur API ${Build.VERSION.SDK_INT} — famille DURAND"
        val enteteTemoin = FormatBinaire.EnteteMessage(
            familleUuid = familleUuid,
            enfantUuid = enfantUuid,
            epoque = 1L,
            empreinteRegistre = empreinteRegistre,
            roleAuteur = "enfant",
            auteurId = "enfant-lea-durand",
            installationSignataire = "inst-android-survie",
            appairageUuid = "20000000-0000-4000-8000-000000000002",
            messageUuid = "44444444-4444-4444-8444-444444444444",
            reponseAUuid = null,
            piecesUuids = emptyList(),
            referenceAffichageUuid = null,
            sel = ByteArray(32),
        )
        val msgTemoin = MessageriePreuve.chiffrerMessage(cleEpoqueTemoin, handleEcdsa.privateKey, enteteTemoin, texteTemoin)

        OutilsPreuveAndroid.ecrireFichierJson(
            OutilsPreuveAndroid.FICHIER_TEMOIN,
            JSONObject().apply {
                put("famille_uuid", familleUuid)
                put("enfant_uuid", enfantUuid)
                put("empreinte_registre_hex", FormatBinaire.octetsVersHex(empreinteRegistre))
                put("empreinte_ecdh_hex", infoCles.empreinteEcdhHex)
                put("empreinte_ecdsa_hex", infoCles.empreinteEcdsaHex)
                put("pk_ecdh_hex", FormatBinaire.octetsVersHex(infoCles.pkEcdh65))
                put("pk_ecdsa_hex", FormatBinaire.octetsVersHex(infoCles.pkEcdsa65))
                put("cle_epoque_hex", FormatBinaire.octetsVersHex(cleEpoqueTemoin))
                put("info_hex", FormatBinaire.octetsVersHex(infoTemoin))
                put("enc_hex", FormatBinaire.octetsVersHex(envTemoin.enc))
                put("chiffre_hex", FormatBinaire.octetsVersHex(envTemoin.chiffre))
                put("texte_temoin", texteTemoin)
                put("paquet_message_hex", FormatBinaire.octetsVersHex(msgTemoin.paquetOctets))
            },
        )

        // 5. Mesures de temps : HPKE A (Tink logiciel) vs HPKE B (clé persistante réelle), texte et vidéo 20 Mio
        // Chauffe
        repeat(3) {
            val eA = HpkeSolutionA.scellerEnveloppeA(waPkR65, infoTemoin, cleEpoqueTemoin)
            HpkeSolutionA.ouvrirEnveloppeA(waPkR65, waSkR32, eA.enc, infoTemoin, eA.chiffre)
            val eB = HpkeSolutionB.scellerEnveloppeB(handleEcdh.pk65, infoTemoin, cleEpoqueTemoin)
            HpkeSolutionB.ouvrirEnveloppeB(handleEcdh.privateKey, handleEcdh.pk65, eB.enc, infoTemoin, eB.chiffre)
        }

        val nIter = 20
        val chiffreurA = HpkeSolutionA.creerChiffreurA(waPkR65)
        val dechiffreurA = HpkeSolutionA.creerDechiffreurA(waPkR65, waSkR32)
        val tACache0 = System.nanoTime()
        repeat(nIter) {
            val brut = chiffreurA.encrypt(cleEpoqueTemoin, infoTemoin)
            dechiffreurA.decrypt(brut, infoTemoin)
        }
        val hpkeAPrimitiveReutiliseeMs = (System.nanoTime() - tACache0) / 1_000_000.0 / nIter

        val tA0 = System.nanoTime()
        repeat(nIter) {
            val e = HpkeSolutionA.scellerEnveloppeA(waPkR65, infoTemoin, cleEpoqueTemoin)
            HpkeSolutionA.ouvrirEnveloppeA(waPkR65, waSkR32, e.enc, infoTemoin, e.chiffre)
        }
        val hpkeAMs = (System.nanoTime() - tA0) / 1_000_000.0 / nIter

        val tB0 = System.nanoTime()
        repeat(nIter) {
            val e = HpkeSolutionB.scellerEnveloppeB(handleEcdh.pk65, infoTemoin, cleEpoqueTemoin)
            HpkeSolutionB.ouvrirEnveloppeB(handleEcdh.privateKey, handleEcdh.pk65, e.enc, infoTemoin, e.chiffre)
        }
        val hpkeBMs = (System.nanoTime() - tB0) / 1_000_000.0 / nIter

        val texteBench = "Bonjour maman ! Je viens d'arriver au collège, tout va bien 🎒"
        val ivsMsg = HashSet<String>()
        var dernierMsg: MessageriePreuve.ResultatMessageChiffre? = null
        val tMsgC0 = System.nanoTime()
        repeat(nIter) {
            val m = MessageriePreuve.chiffrerMessage(cleEpoqueTemoin, handleEcdsa.privateKey, enteteTemoin, texteBench)
            ivsMsg.add(FormatBinaire.octetsVersHex(m.iv12))
            dernierMsg = m
        }
        val texteChiffreMs = (System.nanoTime() - tMsgC0) / 1_000_000.0 / nIter
        assertEquals(nIter, ivsMsg.size)

        val contexteBench = MessageriePreuve.ContexteAttenduMessage(
            familleUuid = familleUuid,
            enfantUuid = enfantUuid,
            epoque = 1L,
            empreinteRegistre = empreinteRegistre,
            signataire = MessageriePreuve.SignataireApprouve(
                auteurId = "enfant-lea-durand",
                role = "enfant",
                installation = "inst-android-survie",
                appairageUuid = "20000000-0000-4000-8000-000000000002",
            ),
        )
        val tMsgD0 = System.nanoTime()
        repeat(nIter) {
            MessageriePreuve.dechiffrerEtVerifierMessage(cleEpoqueTemoin, handleEcdsa.publicKey, dernierMsg!!.paquetOctets, contexteBench)
        }
        val texteDechiffreMs = (System.nanoTime() - tMsgD0) / 1_000_000.0 / nIter

        // Vidéo 20 Mio (80 blocs x 256 Kio, IV aléatoire 96 bits par bloc)
        val video = ByteArray(MessageriePreuve.TAILLE_VIDEO_20_MIO)
        for (i in video.indices step 4096) video[i] = ((i ushr 12) and 0xFF).toByte()
        val cleFichier = MessageriePreuve.aleatoire(32)
        val pieceUuid = "99999999-8888-4777-8666-555555555555"

        val tVidC0 = System.nanoTime()
        val resVid = MessageriePreuve.chiffrerFichierParBlocs(cleFichier, dernierMsg!!.enteteOctets, pieceUuid, video)
        val videoChiffreMs = (System.nanoTime() - tVidC0) / 1_000_000.0

        assertEquals(80, resVid.nombreBlocs)
        assertTrue(resVid.ivUniques)
        assertEquals(20_973_760, resVid.chiffre.size)

        val tVidD0 = System.nanoTime()
        var videoOuverte: ByteArray? = MessageriePreuve.dechiffrerFichierParBlocs(
            cleFichier,
            dernierMsg!!.enteteOctets,
            pieceUuid,
            resVid.chiffre,
            video.size,
        )
        val videoDechiffreMs = (System.nanoTime() - tVidD0) / 1_000_000.0
        assertEquals(video.size, videoOuverte!!.size)
        assertEquals(video[0], videoOuverte[0])
        assertEquals(video[10_000_000], videoOuverte[10_000_000])
        assertEquals(video[video.size - 1], videoOuverte[video.size - 1])
        // Libérer le tampon déchiffré avant le contrôle d'altération (évite OOM sur API 26)
        videoOuverte = null

        // Vérifier refus 1 octet modifié sur la vidéo (mutation en place puis restauration)
        val idxCorrupt = 262_144 + 40
        resVid.chiffre[idxCorrupt] = (resVid.chiffre[idxCorrupt].toInt() xor 0x01).toByte()
        try {
            doitRefuser("Vidéo bloc modifié") {
                MessageriePreuve.dechiffrerFichierParBlocs(cleFichier, dernierMsg!!.enteteOctets, pieceUuid, resVid.chiffre, video.size)
            }
        } finally {
            resVid.chiffre[idxCorrupt] = (resVid.chiffre[idxCorrupt].toInt() xor 0x01).toByte()
        }

        val rapport = JSONObject().apply {
            put("phase", "phase1")
            put("statut", "VERT")
            put("api_level", Build.VERSION.SDK_INT)
            put("android_release", Build.VERSION.RELEASE)
            put("version_code", OutilsPreuveAndroid.versionCodeCourant())
            put("boot_id", OutilsPreuveAndroid.bootIdNoyau())
            put("mode_ecdh", infoCles.modeEcdh)
            put("ecdh_non_extractible", infoCles.ecdhNonExtractible)
            put("ecdh_encoded_null", infoCles.ecdhEncodedNull)
            put("ecdh_keyinfo", infoCles.ecdhKeyInfoSecurite)
            put("ecdsa_non_extractible", infoCles.ecdsaNonExtractible)
            put("solutionA_accepte_keystore_agree_key", HpkeSolutionA.ACCEPTE_KEYSTORE_PURPOSE_AGREE_KEY)
            put("rfc9180_solutionB_ok", true)
            put("croise_web_vers_android_A_ok", true)
            put("croise_web_vers_android_B_ok", true)
            put("refus_tous_ok", true)
            put(
                "mesures",
                JSONObject().apply {
                    put("hpkeA_primitive_reutilisee_ms", "%.2f".format(java.util.Locale.US, hpkeAPrimitiveReutiliseeMs).toDouble())
                    put("hpkeA_aller_retour_ms", "%.2f".format(java.util.Locale.US, hpkeAMs).toDouble())
                    put("hpkeB_aller_retour_ms", "%.2f".format(java.util.Locale.US, hpkeBMs).toDouble())
                    put("texte_chiffre_ms", "%.2f".format(java.util.Locale.US, texteChiffreMs).toDouble())
                    put("texte_dechiffre_ms", "%.2f".format(java.util.Locale.US, texteDechiffreMs).toDouble())
                    put("video20Mio_taille_chiffree", resVid.chiffre.size)
                    put("video20Mio_blocs", resVid.nombreBlocs)
                    put("video20Mio_iv_uniques", resVid.ivUniques)
                    put("video20Mio_chiffre_ms", "%.1f".format(java.util.Locale.US, videoChiffreMs).toDouble())
                    put("video20Mio_dechiffre_ms", "%.1f".format(java.util.Locale.US, videoDechiffreMs).toDouble())
                },
            )
        }
        OutilsPreuveAndroid.ecrireFichierJson(OutilsPreuveAndroid.FICHIER_RAPPORT_P1, rapport)
    }
}
