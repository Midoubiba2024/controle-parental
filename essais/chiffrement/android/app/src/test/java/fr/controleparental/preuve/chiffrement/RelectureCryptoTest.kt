package fr.controleparental.preuve.chiffrement

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.security.KeyPair

/**
 * Défauts trouvés par la relecture indépendante (RELECTURE-CRYPTO.md) : chaque essai était ROUGE
 * sur la première version de la preuve. Données fictives (famille DURAND, enfant Léa).
 */
class RelectureCryptoTest {
    private val cleEpoque = ByteArray(32) { 0x42 }
    private val parent: KeyPair = HpkeSolutionB.genererPaireEphemereP256()

    private val entete = FormatBinaire.EnteteMessage(
        familleUuid = "11111111-2222-4333-8444-555555555555",
        enfantUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        epoque = 1L,
        empreinteRegistre = ByteArray(32) { 0x3c },
        roleAuteur = "parent",
        auteurId = "parent-maman-durand",
        installationSignataire = "inst-web-maman-1",
        appairageUuid = null,
        messageUuid = "40000000-0000-4000-8000-000000000004",
        reponseAUuid = null,
        piecesUuids = emptyList(),
        referenceAffichageUuid = null,
        sel = ByteArray(32),
    )

    /** Ce que le registre approuvé dit de la clé du parent. */
    private val attendu = MessageriePreuve.ContexteAttenduMessage(
        familleUuid = entete.familleUuid,
        enfantUuid = entete.enfantUuid,
        epoque = entete.epoque,
        empreinteRegistre = entete.empreinteRegistre,
        signataire = MessageriePreuve.SignataireApprouve(
            auteurId = "parent-maman-durand",
            role = "parent",
            installation = "inst-web-maman-1",
            appairageUuid = null,
        ),
    )

    private fun doitRefuserProprement(description: String, bloc: () -> Unit) {
        try {
            bloc()
        } catch (_: IllegalArgumentException) {
            return
        } catch (e: Throwable) {
            fail("$description : arrêt brutal (${e.javaClass.simpleName}) au lieu d'un refus")
        }
        fail("$description : accepté à tort")
    }

    private fun ouvrir(paquet: ByteArray) =
        MessageriePreuve.dechiffrerEtVerifierMessage(cleEpoque, parent.public, paquet, attendu)

    @Test
    fun uneLongueurGeanteEstRefuseeSansReserverDeMemoire() {
        val paquet = FormatBinaire.PREFIXE_FORMAT + byteArrayOf(0x21, 0x01, 0x7F, -1, -1, -1)
        doitRefuserProprement("longueur annoncée de 2 Go") { ouvrir(paquet) }
    }

    @Test
    fun unTexteUtf8InvalideEstRefuse() {
        val octets = FormatBinaire.EcrivainBinaire().octets(byteArrayOf(0x4C, 0xC3.toByte(), 0x28)).terminer()
        doitRefuserProprement("UTF-8 invalide") { FormatBinaire.LecteurBinaire(octets).texte() }
    }

    @Test
    fun uneMarqueInvisibleEnTeteResteUneDifference() {
        val octets = FormatBinaire.EcrivainBinaire().texte("\uFEFFparent").terminer()
        assertEquals("\uFEFFparent", FormatBinaire.LecteurBinaire(octets).texte())
    }

    @Test
    fun unParentNePeutPasSignerAuNomDeLea() {
        val casUsurpes = mapOf(
            "auteur" to entete.copy(auteurId = "enfant-lea-durand"),
            "rôle" to entete.copy(roleAuteur = "enfant"),
            "installation" to entete.copy(installationSignataire = "inst-android-lea"),
            "appairage" to entete.copy(appairageUuid = "20000000-0000-4000-8000-000000000002"),
        )
        for ((champ, usurpe) in casUsurpes) {
            val res = MessageriePreuve.chiffrerMessage(cleEpoque, parent.private, usurpe, "Je vais bien")
            doitRefuserProprement("$champ usurpé") { ouvrir(res.paquetOctets) }
        }
        val honnete = MessageriePreuve.chiffrerMessage(cleEpoque, parent.private, entete, "Je vais bien")
        assertEquals("Je vais bien", ouvrir(honnete.paquetOctets).texte)
    }

    @Test
    fun lesPiecesAnnonceesEtLeursEmpreintesSontEnMemeNombre() {
        val avecPiece = entete.copy(piecesUuids = listOf("99999999-8888-4777-8666-555555555555"))
        val sansEmpreinte = MessageriePreuve.chiffrerMessage(cleEpoque, parent.private, avecPiece, "Photo")
        doitRefuserProprement("pièce sans empreinte") { ouvrir(sansEmpreinte.paquetOctets) }
        val complet = MessageriePreuve.chiffrerMessage(
            cleEpoque, parent.private, avecPiece, "Photo", listOf(ByteArray(32) { 7 }),
        )
        assertEquals("Photo", ouvrir(complet.paquetOctets).texte)
    }

    @Test
    fun unSecretQuiCommenceParZeroGardeSes32Octets() {
        val texte = listOf("../../vecteurs", "../vecteurs", "essais/chiffrement/vecteurs")
            .map { File(it, "ecdh-zero-de-tete.json") }.first { it.exists() }.readText()
        fun champ(nom: String) =
            FormatBinaire.hexVersOctets(Regex("\"$nom\": \"([0-9a-f]+)\"").find(texte)!!.groupValues[1])
        assertTrue(champ("ecdh_hex")[0] == 0.toByte())
        val ouvert = HpkeSolutionB.setupBaseRB(
            champ("enc_hex"),
            HpkeSolutionB.importerClePriveeP256PourTest(champ("sk_destinataire_hex")),
            champ("pk_destinataire_hex"),
            ByteArray(0),
        )
        assertEquals(
            FormatBinaire.octetsVersHex(champ("shared_secret_hex")),
            FormatBinaire.octetsVersHex(ouvert.sharedSecret),
        )
    }
}
