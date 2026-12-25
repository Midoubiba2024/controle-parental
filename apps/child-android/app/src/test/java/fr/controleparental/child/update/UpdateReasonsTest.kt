package fr.controleparental.child.update

import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.update.UpdatePolicy.InstallReport
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 37 — Pourquoi une mise à jour a échoué : le compte rendu d'Android est traduit en une
 * raison FERMÉE (docs/22-MISES-A-JOUR-AUTO.md §5), seule à partir vers le serveur. Messages et
 * codes relevés dans le code d'Android 14, 16 et 17 (VerificationUtils, VerifyingSession,
 * PackageInstallerSession).
 */
class UpdateReasonsTest {

    /** Refus que l'API publique d'Android range tous sous un même statut. */
    private fun annule(message: String?, code: Int? = null) =
        UpdatePolicy.installFailureReason(InstallReport(UpdatePolicy.STATUS_FAILURE_ABORTED, sessionId = 42, message = message, legacyStatus = code))

    @Test fun chaqueRefusConnuASaRaison() {
        // Refus de la protection et délai dépassé : même code (-22), seul le texte les distingue.
        assertEquals(
            UpdatePolicy.INSTALL_VERIFIER_REJECTED,
            annule("INSTALL_FAILED_VERIFICATION_FAILURE: Install not allowed for file:///data/app/vmdl42.tmp", VERIFICATION),
        )
        assertEquals(
            UpdatePolicy.INSTALL_VERIFIER_TIMEOUT,
            annule("INSTALL_FAILED_VERIFICATION_FAILURE: Verification timed out for file:///data/app/vmdl42.tmp", VERIFICATION),
        )
        // Refus d'une personne et session abandonnée : même code aussi (-115).
        assertEquals(UpdatePolicy.INSTALL_USER_DECLINED, annule("INSTALL_FAILED_ABORTED: User rejected permissions", ANNULEE))
        assertEquals(UpdatePolicy.INSTALL_SESSION_ABANDONED, annule("INSTALL_FAILED_ABORTED: Session was abandoned", ANNULEE))
        assertEquals(
            UpdatePolicy.INSTALL_SESSION_ABANDONED,
            annule("INSTALL_FAILED_ABORTED: Session was abandoned because the parent session is abandoned", ANNULEE),
        )
    }

    @Test fun leTexteSuffitSansCodeEtSansPrefixe() {
        assertEquals(UpdatePolicy.INSTALL_USER_DECLINED, annule("INSTALL_FAILED_ABORTED: User rejected permissions"))
        assertEquals(UpdatePolicy.INSTALL_VERIFIER_REJECTED, annule("Install not allowed for file:///data/app/vmdl42.tmp"))
        assertEquals(UpdatePolicy.INSTALL_VERIFIER_TIMEOUT, annule("-22: verification timed out"))
    }

    @Test fun sansTexteConnuLeCodeInterneSert() {
        for (texte in listOf(null, "", "INSTALL_FAILED_VERIFICATION_FAILURE", "INSTALL_FAILED_VERIFICATION_FAILURE: texte d'un constructeur")) {
            assertEquals(UpdatePolicy.INSTALL_VERIFIER_REJECTED, annule(texte, VERIFICATION))
        }
        assertEquals(UpdatePolicy.INSTALL_VERIFIER_TIMEOUT, annule("INSTALL_FAILED_VERIFICATION_TIMEOUT", VERIFICATION_DELAI))
        // -115 : refus d'une personne OU abandon. On ne devine pas.
        assertEquals(UpdatePolicy.INSTALL_ABORTED, annule("INSTALL_FAILED_ABORTED", ANNULEE))
    }

    @Test fun messageInconnuResteUneAnnulationSansPrecision() {
        val inconnus = listOf(
            null, "", " ", ":", ": ", "INSTALL_FAILED_ABORTED: ", "Refusé par le téléphone",
            // Le texte attendu doit OUVRIR le message : un nom de fichier ou une phrase ne trompe pas.
            "INSTALL_FAILED_ABORTED: Échec sur /data/app/Session was abandoned.apk",
            "INSTALL_FAILED_ABORTED: autre chose: Install not allowed",
            "x".repeat(100_000),
        )
        for (m in inconnus) assertEquals("« ${m?.take(60)} »", UpdatePolicy.INSTALL_ABORTED, annule(m))
        assertEquals(UpdatePolicy.INSTALL_ABORTED, annule("INSTALL_FAILED_ABORTED: Refusé", code = -999))
    }

    @Test fun laVerificationDuDeveloppeurPasseAvantLeTexte() {
        // Android 17 : même statut, même code et parfois mêmes premiers mots que la protection du téléphone.
        for (texte in listOf(
            "INSTALL_FAILED_VERIFICATION_FAILURE: Verification timed out; missing a response from the verifier within the time limit",
            "INSTALL_FAILED_VERIFICATION_FAILURE: Verifier rejected the installation",
            null,
        )) {
            val r = InstallReport(UpdatePolicy.STATUS_FAILURE_ABORTED, 42, texte, VERIFICATION, developerVerificationFailed = true)
            assertEquals(UpdatePolicy.INSTALL_DEVELOPER_VERIFICATION, UpdatePolicy.installFailureReason(r))
        }
        // Tant que ce n'est pas un échec, ce n'est pas une raison (Android demande d'abord un appui).
        assertNull(UpdatePolicy.installFailureReason(InstallReport(UpdatePolicy.STATUS_PENDING_USER_ACTION, 42, developerVerificationFailed = true)))
    }

    @Test fun lesAutresStatutsGardentLeurRaisonQuelQueSoitLeTexte() {
        val attendu = mapOf(
            UpdatePolicy.STATUS_FAILURE to "install_failed", UpdatePolicy.STATUS_FAILURE_BLOCKED to "install_blocked",
            UpdatePolicy.STATUS_FAILURE_INVALID to "install_invalid", UpdatePolicy.STATUS_FAILURE_CONFLICT to "install_conflict",
            UpdatePolicy.STATUS_FAILURE_STORAGE to "storage", UpdatePolicy.STATUS_FAILURE_INCOMPATIBLE to "install_incompatible",
            UpdatePolicy.STATUS_FAILURE_TIMEOUT to "install_timeout", 42 to "install_failed",
        )
        for ((statut, raison) in attendu) {
            assertEquals(raison, UpdatePolicy.installFailureReason(InstallReport(statut)))
            assertEquals(raison, UpdatePolicy.installFailureReason(InstallReport(statut, 42, "INSTALL_FAILED_X: Session was abandoned", ANNULEE)))
        }
        assertNull(UpdatePolicy.installFailureReason(InstallReport(UpdatePolicy.STATUS_SUCCESS)))
    }

    /** Raisons déclarées dans le bloc « Raisons » d'UpdatePolicy.kt (le même que lit la console). */
    private fun raisonsDeclarees(): Set<String> {
        val bloc = RepoFiles.text(POLITIQUE).substringAfter("// --- Raisons").substringBefore("// --- ")
        return Regex("const val \\w+ = \"([^\"]+)\"").findAll(bloc).map { it.groupValues[1] }.toSet()
    }

    @Test fun seuleUneRaisonDeLaListeFermeePeutPartir() {
        val declarees = raisonsDeclarees()
        assertTrue("bloc des raisons introuvable ou vide : $declarees", declarees.size >= 25)
        for (r in declarees) {
            assertTrue("format attendu par le serveur : $r", Regex("^[a-z][a-z0-9_]{0,63}$").matches(r))
            // Invariant (b) : le mot même d'une raison n'évoque ni un appel, ni un SOS.
            for (mot in listOf("call", "sos", "appel", "recent")) assertFalse("$r contient « $mot »", mot in r)
        }
        // Quoi qu'Android réponde, ce qui part est une de ces raisons — jamais son message.
        val messages = listOf(null, "", "Install not allowed", "INSTALL_FAILED_ABORTED: User rejected permissions", "/data/app/~~secret/base.apk", "Léa DURAND")
        for (statut in -5..20) for (m in messages) for (code in listOf(null, -22, -21, -115, -1, 0)) for (dev in listOf(false, true)) {
            val issue = UpdatePolicy.installOutcome(InstallReport(statut, 42, m, code, dev), failures = 1)
            assertTrue("${issue.detail} (statut $statut, message $m)", issue.detail == null || issue.detail in declarees)
        }
        // Aucune raison écrite ailleurs que dans ce bloc : la console la manquerait.
        val installateur = RepoFiles.text(INSTALLATEUR)
        val hors = RepoFiles.text(POLITIQUE).replaceFirst(RepoFiles.text(POLITIQUE).substringAfter("// --- Raisons").substringBefore("// --- "), "")
        for (r in declarees) {
            assertFalse("« $r » écrite en toutes lettres dans AppUpdater.kt", "\"$r\"" in installateur)
            assertFalse("« $r » écrite hors du bloc des raisons", "\"$r\"" in hors)
        }
    }

    @Test fun lEnfantSaitQueSesParentsVoientLaRaisonDUnBlocage() {
        val enfant = RepoFiles.androidStrings().getValue("shared_device")
        val console = RepoFiles.consoleValue("see: {", 8, "device")
        for ((ou, texte) in listOf("« Mes données »" to enfant, "carte de la console" to console)) {
            assertTrue("$ou : la raison d'un blocage — $texte", Regex("bloquée.{0,40}(pourquoi|raison)").containsMatchIn(texte))
            assertTrue("$ou : une confirmation refusée — $texte", Regex("confirmation a été refusée sur le téléphone").containsMatchIn(texte))
        }
    }

    @Test fun lEnfantEstPrevenuDUnRefusDeLaProtectionUneFoisParVersion() {
        val refus = setOf(UpdatePolicy.INSTALL_VERIFIER_REJECTED, UpdatePolicy.INSTALL_BLOCKED, UpdatePolicy.INSTALL_DEVELOPER_VERIFICATION)
        for (raison in raisonsDeclarees() + null) {
            assertEquals("$raison", raison in refus, UpdatePolicy.blockedNoticeDue(raison, version = 900, lastNoticeVersion = null))
        }
        assertFalse("déjà dit", UpdatePolicy.blockedNoticeDue(UpdatePolicy.INSTALL_BLOCKED, version = 900, lastNoticeVersion = 900))
        assertTrue("version suivante", UpdatePolicy.blockedNoticeDue(UpdatePolicy.INSTALL_BLOCKED, version = 901, lastNoticeVersion = 900))
    }

    /** L'avis renvoie vers les parents ; il ne pousse jamais l'enfant à couper une protection. */
    @Test fun lAvisDeBlocageNInvitePasACouperLaProtection() {
        val textes = RepoFiles.androidStrings()
        val avis = textes.getValue("update_blocked_title") + " " + textes.getValue("update_blocked_text")
        assertTrue(avis, "tes parents" in avis)
        for (mot in listOf("désactiv", "coupe", "Play Protect", "Réglages", "réglages")) assertFalse("« $mot » dans : $avis", mot in avis)
    }

    @Test fun lAttenteAvantUnNouvelEssaiDependDeLaRaison() {
        fun attente(message: String, echecs: Int, demandes: Int = 0, dev: Boolean = false) = UpdatePolicy.installOutcome(
            InstallReport(UpdatePolicy.STATUS_FAILURE_ABORTED, 42, message, developerVerificationFailed = dev), echecs, demandes,
        ).retryInMs
        // Protection du téléphone, vérification du développeur : 30 min dès le premier refus
        // (chaque essai peut faire réapparaître un avertissement d'Android).
        assertEquals(30 * MINUTE, attente("X: Install not allowed", echecs = 1))
        assertEquals(30 * MINUTE, attente("X: Verifier rejected the installation", echecs = 1, dev = true))
        // Une personne a dit non : on ne redemande pas dans la minute, et de moins en moins souvent.
        assertEquals(30 * MINUTE, attente("X: User rejected permissions", echecs = 1))
        assertEquals(30 * MINUTE, attente("X: User rejected permissions", echecs = 1, demandes = 1))
        assertEquals(60 * MINUTE, attente("X: User rejected permissions", echecs = 2, demandes = 2))
        assertEquals(8 * 60 * MINUTE, attente("X: User rejected permissions", echecs = 9, demandes = 9))
        // Le reste peut passer tout seul : attente croissante, comme avant.
        for (m in listOf("X: Verification timed out", "X: Session was abandoned", "X: inconnu")) {
            assertEquals(1 * MINUTE, attente(m, echecs = 1))
            assertEquals(4 * MINUTE, attente(m, echecs = 3))
        }
    }

    // --- De quelle session parle Android ? ------------------------------------------------

    @Test fun seulLeCompteRenduDeLaSessionEnCoursCompte() {
        fun concerne(annoncee: Int?, enCours: Int?) = UpdatePolicy.concernsCurrentSession(InstallReport(3, annoncee), enCours)
        assertTrue(concerne(annoncee = 42, enCours = 42))
        assertFalse("ancienne session", concerne(annoncee = 41, enCours = 42))
        assertFalse("aucun essai en cours", concerne(annoncee = 41, enCours = null))
        // Session non précisée : jamais vu (Android la joint toujours). Tant qu'un essai est en
        // cours, on le croit — sinon son échec serait perdu.
        assertTrue(concerne(annoncee = null, enCours = 42))
        assertFalse(concerne(annoncee = null, enCours = null))
    }

    private companion object {
        const val MINUTE = 60_000L
        const val POLITIQUE = "apps/child-android/app/src/main/java/fr/controleparental/child/update/UpdatePolicy.kt"
        const val INSTALLATEUR = "apps/child-android/app/src/main/java/fr/controleparental/child/update/AppUpdater.kt"
        // Codes internes d'Android (PackageManager.INSTALL_FAILED_…).
        const val VERIFICATION_DELAI = -21
        const val VERIFICATION = -22
        const val ANNULEE = -115
    }
}
