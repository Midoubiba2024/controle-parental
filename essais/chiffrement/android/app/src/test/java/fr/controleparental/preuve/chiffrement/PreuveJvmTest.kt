package fr.controleparental.preuve.chiffrement

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec

/**
 * Tests JVM rapides (sans émulateur) :
 * - Vecteurs OFFICIELS RFC 9180 (CFRG test-vectors.json) sur Solution B (et interop Solution A Tink)
 * - Vecteurs croisés figés Web <-> Android (Solution A et Solution B)
 * - Refus strict sur 1 octet modifié, mauvais destinataire, mauvais contexte
 * - Vidéo de 20 Mio par blocs de 256 Kio avec IV aléatoire neuf de 96 bits par bloc
 */
class PreuveJvmTest {
    private fun chargerVecteurJson(nomFichier: String): JSONObject {
        val candidats = listOf(
            File("../../vecteurs/$nomFichier"),
            File("../vecteurs/$nomFichier"),
            File("essais/chiffrement/vecteurs/$nomFichier"),
        )
        val fichier = candidats.firstOrNull { it.exists() }
            ?: error("Fichier vecteur introuvable : $nomFichier (cwd=${File(".").absolutePath})")
        return JSONObject(fichier.readText(Charsets.UTF_8))
    }

    private fun deriveScalarP256(ikm: ByteArray): ByteArray {
        val dkpPrk = HpkeSolutionB.labeledExtract(ByteArray(0), "dkp_prk", ikm, HpkeSolutionB.SUITE_ID_KEM)
        for (counter in 0 until 256) {
            val cand = HpkeSolutionB.labeledExpand(
                dkpPrk,
                "candidate",
                byteArrayOf(counter.toByte()),
                32,
                HpkeSolutionB.SUITE_ID_KEM,
            )
            val sk = BigInteger(1, cand)
            if (sk > BigInteger.ZERO && sk < HpkeSolutionB.P256_ORDER) return cand
        }
        error("DeriveKeyPair échec")
    }

    private fun doitRefuser(description: String, bloc: () -> Unit) {
        try {
            bloc()
            fail("Refus attendu mais réussi : $description")
        } catch (_: Exception) {
            // Attendu
        }
    }

    @Test
    fun vecteursOfficielsRfc9180SolutionB() {
        val racine = chargerVecteurJson("rfc9180-p256-aes256gcm.json")
        val v = racine.getJSONObject("p256_hkdfsha256_aes256gcm_base")

        assertEquals(0, v.getInt("mode"))
        assertEquals(0x0010, v.getInt("kem_id"))
        assertEquals(0x0001, v.getInt("kdf_id"))
        assertEquals(0x0002, v.getInt("aead_id"))

        // 1. DeriveKeyPair(ikmR) et DeriveKeyPair(ikmE)
        val skRmDerive = deriveScalarP256(FormatBinaire.hexVersOctets(v.getString("ikmR")))
        val skEmDerive = deriveScalarP256(FormatBinaire.hexVersOctets(v.getString("ikmE")))
        assertEquals(v.getString("skRm"), FormatBinaire.octetsVersHex(skRmDerive))
        assertEquals(v.getString("skEm"), FormatBinaire.octetsVersHex(skEmDerive))

        val pkRm = FormatBinaire.hexVersOctets(v.getString("pkRm"))
        val pkEm = FormatBinaire.hexVersOctets(v.getString("pkEm"))
        val skRm = FormatBinaire.hexVersOctets(v.getString("skRm"))
        val skEm = FormatBinaire.hexVersOctets(v.getString("skEm"))
        val info = FormatBinaire.hexVersOctets(v.getString("info"))

        val paireE = java.security.KeyPair(
            HpkeSolutionB.importerClePubliqueP256(pkEm),
            HpkeSolutionB.importerClePriveeP256PourTest(skEm),
        )
        val privR = HpkeSolutionB.importerClePriveeP256PourTest(skRm)

        // 2. SetupBaseS et SetupBaseR
        val resS = HpkeSolutionB.setupBaseSB(pkRm, info, paireE)
        assertEquals(v.getString("enc"), FormatBinaire.octetsVersHex(resS.enc))
        assertEquals(v.getString("shared_secret"), FormatBinaire.octetsVersHex(resS.sharedSecret))
        assertEquals(v.getString("key_schedule_context"), FormatBinaire.octetsVersHex(resS.contexte.etat.keyScheduleContext))
        assertEquals(v.getString("secret"), FormatBinaire.octetsVersHex(resS.contexte.etat.secret))
        assertEquals(v.getString("key"), FormatBinaire.octetsVersHex(resS.contexte.etat.key))
        assertEquals(v.getString("base_nonce"), FormatBinaire.octetsVersHex(resS.contexte.etat.baseNonce))
        assertEquals(v.getString("exporter_secret"), FormatBinaire.octetsVersHex(resS.contexte.etat.exporterSecret))

        val resR = HpkeSolutionB.setupBaseRB(FormatBinaire.hexVersOctets(v.getString("enc")), privR, pkRm, info)
        assertEquals(v.getString("shared_secret"), FormatBinaire.octetsVersHex(resR.sharedSecret))
        assertEquals(v.getString("key"), FormatBinaire.octetsVersHex(resR.contexte.etat.key))
        assertEquals(v.getString("base_nonce"), FormatBinaire.octetsVersHex(resR.contexte.etat.baseNonce))

        // 3. Toutes les encryptions sauvegardées (seq 0..7 et seq 256)
        val encryptions = v.getJSONArray("encryptions")
        for (i in 0 until encryptions.length()) {
            val e = encryptions.getJSONObject(i)
            val seq = e.getLong("seq")
            val aad = FormatBinaire.hexVersOctets(e.getString("aad"))
            val pt = FormatBinaire.hexVersOctets(e.getString("pt"))
            val ctAttendu = FormatBinaire.hexVersOctets(e.getString("ct"))
            val ctProduit = resS.contexte.sceller(aad, pt, seq)
            assertEquals("Seal seq=$seq", e.getString("ct"), FormatBinaire.octetsVersHex(ctProduit))
            val ptOuvert = resR.contexte.ouvrir(aad, ctAttendu, seq)
            assertEquals("Open seq=$seq", e.getString("pt"), FormatBinaire.octetsVersHex(ptOuvert))
        }

        // 4. Exports RFC 9180
        val exports = v.getJSONArray("exports")
        for (i in 0 until exports.length()) {
            val ex = exports.getJSONObject(i)
            val valExport = resR.contexte.exporterSecret(
                FormatBinaire.hexVersOctets(ex.getString("exporter_context")),
                ex.getInt("L"),
            )
            assertEquals(ex.getString("exported_value"), FormatBinaire.octetsVersHex(valExport))
        }
    }

    @Test
    fun interopSolutionATinkEtSolutionB() {
        assertFalse(HpkeSolutionA.ACCEPTE_KEYSTORE_PURPOSE_AGREE_KEY)
        val racine = chargerVecteurJson("rfc9180-p256-aes256gcm.json")
        val v = racine.getJSONObject("p256_hkdfsha256_aes256gcm_base")
        val pkRm = FormatBinaire.hexVersOctets(v.getString("pkRm"))
        val skRm = FormatBinaire.hexVersOctets(v.getString("skRm"))
        val privR = HpkeSolutionB.importerClePriveeP256PourTest(skRm)
        val info = FormatBinaire.hexVersOctets(v.getString("info"))
        val clair = "CleEpoque32OctetsPourTestTink!!!".toByteArray(Charsets.UTF_8)

        // Tink scelle -> Solution B ouvre
        val envA = HpkeSolutionA.scellerEnveloppeA(pkRm, info, clair)
        val ouvBA = HpkeSolutionB.ouvrirEnveloppeB(privR, pkRm, envA.enc, info, envA.chiffre)
        assertArrayEquals(clair, ouvBA)

        // Solution B scelle (AAD vide) -> Tink ouvre
        val envB = HpkeSolutionB.scellerEnveloppeB(pkRm, info, clair)
        val ouvAB = HpkeSolutionA.ouvrirEnveloppeA(pkRm, skRm, envB.enc, info, envB.chiffre)
        assertArrayEquals(clair, ouvAB)
    }

    @Test
    fun vecteursCroisesWebAndroidEtRefus() {
        val donnees = chargerVecteurJson("croises-web-android.json")
        val autrePaire = HpkeSolutionB.genererPaireEphemereP256()
        val autrePk65 = HpkeSolutionB.exporterClePubliqueP256(autrePaire.public)

        for (sens in listOf("web_vers_android", "android_vers_web")) {
            val v = donnees.getJSONObject(sens)
            val ctx = v.getJSONObject("contexte")
            val dest = v.getJSONObject("destinataire_ecdh")
            val auteur = v.getJSONObject("auteur_ecdsa")
            val env = v.getJSONObject("enveloppe")
            val msg = v.getJSONObject("message")

            val pkR65 = FormatBinaire.hexVersOctets(dest.getString("pk_hex"))
            val skR32 = FormatBinaire.hexVersOctets(dest.getString("sk_hex"))
            val privR = HpkeSolutionB.importerClePriveeP256PourTest(skR32)
            val empreinteRegistre = FormatBinaire.hexVersOctets(ctx.getString("empreinte_registre_hex"))

            // Recalculer l'info binaire et vérifier l'identité octet pour octet avec le Web
            val infoRecalcule = FormatBinaire.encoderInfoEnveloppe(
                FormatBinaire.ContexteEnveloppe(
                    familleUuid = ctx.getString("famille_uuid"),
                    enfantUuid = ctx.getString("enfant_uuid"),
                    epoque = ctx.getLong("epoque"),
                    empreinteRegistre = empreinteRegistre,
                    emetteurId = ctx.getString("emetteur_id"),
                    destinataireId = ctx.getString("destinataire_id"),
                    roleDestinataire = ctx.getString("role_destinataire"),
                    empreinteCleDestinataire = MessageriePreuve.sha256(pkR65),
                ),
            )
            assertEquals("$sens info binaire identique Web/Android", env.getString("info_hex"), FormatBinaire.octetsVersHex(infoRecalcule))

            val enc = FormatBinaire.hexVersOctets(env.getString("enc_hex"))
            val ct = FormatBinaire.hexVersOctets(env.getString("chiffre_hex"))
            val cleEpoqueAttendue = v.getString("cle_epoque_hex")

            // Solution A (Tink) et Solution B ouvrent toutes deux l'enveloppe Web
            val kA = HpkeSolutionA.ouvrirEnveloppeA(pkR65, skR32, enc, infoRecalcule, ct)
            val kB = HpkeSolutionB.ouvrirEnveloppeB(privR, pkR65, enc, infoRecalcule, ct)
            assertEquals("$sens HPKE A", cleEpoqueAttendue, FormatBinaire.octetsVersHex(kA))
            assertEquals("$sens HPKE B", cleEpoqueAttendue, FormatBinaire.octetsVersHex(kB))

            // Message signé par Web vérifié et déchiffré sur Android
            val pkSig = HpkeSolutionB.importerClePubliqueP256(FormatBinaire.hexVersOctets(auteur.getString("pk_hex")))
            val paquet = FormatBinaire.hexVersOctets(msg.getString("paquet_hex"))
            val contexteAttendu = MessageriePreuve.ContexteAttenduMessage(
                familleUuid = ctx.getString("famille_uuid"),
                enfantUuid = ctx.getString("enfant_uuid"),
                epoque = ctx.getLong("epoque"),
                empreinteRegistre = empreinteRegistre,
                signataire = MessageriePreuve.SignataireApprouve(
                    auteurId = ctx.getString("auteur_id"),
                    role = ctx.getString("role_auteur"),
                    installation = ctx.getString("installation_signataire"),
                    appairageUuid = ctx.optString("appairage_uuid").ifEmpty { null },
                ),
            )
            val ouvert = MessageriePreuve.dechiffrerEtVerifierMessage(kB, pkSig, paquet, contexteAttendu)
            assertEquals("$sens texte clair", msg.getString("texte_clair"), ouvert.texte)

            // Refus obligatoires : 1 octet changé, mauvais destinataire, mauvais contexte
            val ctMod = ct.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 0x01).toByte() }
            doitRefuser("$sens A octet changé") { HpkeSolutionA.ouvrirEnveloppeA(pkR65, skR32, enc, infoRecalcule, ctMod) }
            doitRefuser("$sens B octet changé") { HpkeSolutionB.ouvrirEnveloppeB(privR, pkR65, enc, infoRecalcule, ctMod) }

            val encMod = enc.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 0x01).toByte() }
            doitRefuser("$sens B enc changé") { HpkeSolutionB.ouvrirEnveloppeB(privR, pkR65, encMod, infoRecalcule, ct) }

            doitRefuser("$sens B mauvais destinataire") {
                HpkeSolutionB.ouvrirEnveloppeB(autrePaire.private, autrePk65, enc, infoRecalcule, ct)
            }

            val infoMod = infoRecalcule.copyOf().also { it[10] = (it[10].toInt() xor 0x01).toByte() }
            doitRefuser("$sens A mauvais contexte") { HpkeSolutionA.ouvrirEnveloppeA(pkR65, skR32, enc, infoMod, ct) }
            doitRefuser("$sens B mauvais contexte") { HpkeSolutionB.ouvrirEnveloppeB(privR, pkR65, enc, infoMod, ct) }

            val paquetMod = paquet.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 0x01).toByte() }
            doitRefuser("$sens signature modifiée") {
                MessageriePreuve.dechiffrerEtVerifierMessage(kB, pkSig, paquetMod, contexteAttendu)
            }
            doitRefuser("$sens mauvais enfant") {
                MessageriePreuve.dechiffrerEtVerifierMessage(
                    kB,
                    pkSig,
                    paquet,
                    contexteAttendu.copy(enfantUuid = "ffffffff-ffff-4fff-8fff-ffffffffffff"),
                )
            }
            doitRefuser("$sens mauvaise époque") {
                MessageriePreuve.dechiffrerEtVerifierMessage(kB, pkSig, paquet, contexteAttendu.copy(epoque = 99L))
            }
        }
    }

    @Test
    fun video20MioParBlocsEtSignatureDerP1363() {
        val kpg = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }
        val sigPair = kpg.generateKeyPair()
        val cleEpoque = MessageriePreuve.aleatoire(32)
        val entete = FormatBinaire.EnteteMessage(
            familleUuid = "11111111-2222-4333-8444-555555555555",
            enfantUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
            epoque = 1L,
            empreinteRegistre = ByteArray(32) { 0x55 },
            roleAuteur = "enfant",
            auteurId = "enfant-lea-durand",
            installationSignataire = "inst-jvm-1",
            appairageUuid = "20000000-0000-4000-8000-000000000002",
            messageUuid = "40000000-0000-4000-8000-000000000004",
            reponseAUuid = null,
            piecesUuids = listOf("99999999-8888-4777-8666-555555555555"),
            referenceAffichageUuid = null,
            sel = ByteArray(32),
        )
        // Vérifier plusieurs signatures (DER <-> R||S) et l'unicité des IV aléatoires
        val ivs = HashSet<String>()
        var dernier: MessageriePreuve.ResultatMessageChiffre? = null
        repeat(15) {
            val res = MessageriePreuve.chiffrerMessage(
                cleEpoque,
                sigPair.private,
                entete,
                "Test Léa #$it",
                empreintesDescripteurs = listOf(MessageriePreuve.sha256("descripteur fictif".toByteArray())),
            )
            ivs.add(FormatBinaire.octetsVersHex(res.iv12))
            val ouvert = MessageriePreuve.dechiffrerEtVerifierMessage(
                cleEpoque,
                sigPair.public,
                res.paquetOctets,
                MessageriePreuve.ContexteAttenduMessage(
                    familleUuid = entete.familleUuid,
                    enfantUuid = entete.enfantUuid,
                    epoque = entete.epoque,
                    empreinteRegistre = entete.empreinteRegistre,
                    signataire = MessageriePreuve.SignataireApprouve(
                        auteurId = entete.auteurId,
                        role = entete.roleAuteur,
                        installation = entete.installationSignataire,
                        appairageUuid = entete.appairageUuid,
                    ),
                ),
            )
            assertEquals("Test Léa #$it", ouvert.texte)
            dernier = res
        }
        assertEquals(15, ivs.size)

        // Vidéo fictive 20 Mio -> exactement 80 blocs et 20 973 760 octets
        val video = ByteArray(MessageriePreuve.TAILLE_VIDEO_20_MIO)
        for (i in video.indices step 4096) video[i] = ((i ushr 12) and 0xFF).toByte()
        val cleFichier = MessageriePreuve.aleatoire(32)
        val pieceUuid = "99999999-8888-4777-8666-555555555555"

        val chiffre = MessageriePreuve.chiffrerFichierParBlocs(cleFichier, dernier!!.enteteOctets, pieceUuid, video)
        assertEquals(80, chiffre.nombreBlocs)
        assertTrue(chiffre.ivUniques)
        assertEquals(20_973_760, chiffre.chiffre.size)

        val ouvert = MessageriePreuve.dechiffrerFichierParBlocs(
            cleFichier,
            dernier!!.enteteOctets,
            pieceUuid,
            chiffre.chiffre,
            video.size,
        )
        assertArrayEquals(video, ouvert)

        // 1 octet changé dans le bloc 1 -> refus
        val corrompu = chiffre.chiffre.copyOf()
        corrompu[262_144 + 64] = (corrompu[262_144 + 64].toInt() xor 0x01).toByte()
        doitRefuser("vidéo bloc modifié") {
            MessageriePreuve.dechiffrerFichierParBlocs(cleFichier, dernier!!.enteteOctets, pieceUuid, corrompu, video.size)
        }
    }
}
