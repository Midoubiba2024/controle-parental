package fr.controleparental.child.update

import android.app.Notification
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageInstaller
import android.os.Handler
import android.os.Looper
import android.os.Message
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import java.io.File
import java.io.FileNotFoundException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * LOT 37 — Cycle de vie des sessions d'installation. Android rend compte de CHAQUE session,
 * y compris de celles d'un essai précédent, que l'app abandonne avant d'en lancer un nouveau.
 * Seul le compte rendu de la session EN COURS compte.
 *
 * L'essai passe par le vrai récepteur (UpdateStatusReceiver, tel que déclaré dans le
 * manifeste) et par les vraies préférences de l'app ; les messages et les codes sont ceux du
 * code d'Android (PackageInstallerSession, PackageManager.installStatusToString).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class UpdateSessionTest {

    private val contexte: Context = ApplicationProvider.getApplicationContext()
    private val memoire: SharedPreferences = contexte.getSharedPreferences("app_update", Context.MODE_PRIVATE)

    // --- Outils ------------------------------------------------------------------------

    /** Un essai vient d'être lancé : la session [session] attend la réponse d'Android. */
    private fun essaiEnCours(session: Int, version: Int = VERSION) {
        memoire.edit()
            .putString("state", UpdatePolicy.STATE_INSTALLING)
            .putInt("installing_version", version)
            .putLong("install_started", System.currentTimeMillis())
            .putInt("session_id", session)
            .commit()
    }

    /**
     * Compte rendu d'Android pour une session, comme PackageInstaller l'envoie. Diffusion
     * ORDONNÉE : le dernier récepteur n'est appelé qu'une fois le compte rendu entièrement
     * traité (goAsync → finish), l'essai n'attend donc jamais « au hasard ».
     */
    private fun compteRendu(
        session: Int?, statut: Int, message: String? = null, code: Int? = null, version: Int = VERSION, ecranDAndroid: Intent? = null,
    ) {
        val intention = Intent(contexte, UpdateStatusReceiver::class.java)
            .setAction(AppUpdater.ACTION_INSTALL_STATUS)
            .putExtra(AppUpdater.EXTRA_VERSION, version)
            .putExtra(PackageInstaller.EXTRA_STATUS, statut)
        if (session != null) intention.putExtra(PackageInstaller.EXTRA_SESSION_ID, session)
        if (message != null) intention.putExtra(PackageInstaller.EXTRA_STATUS_MESSAGE, message)
        if (code != null) intention.putExtra("android.content.pm.extra.LEGACY_STATUS", code)
        if (ecranDAndroid != null) intention.putExtra(Intent.EXTRA_INTENT, ecranDAndroid)
        var traite = false
        val fin = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                traite = true
            }
        }
        contexte.sendOrderedBroadcast(intention, null, fin, null, 0, null, null)
        val limite = System.currentTimeMillis() + 10_000L
        while (!traite && System.currentTimeMillis() < limite) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        assertTrue("le compte rendu a été traité jusqu'au bout", traite)
    }

    private fun abandon(session: Int, version: Int = VERSION) =
        compteRendu(session, PackageInstaller.STATUS_FAILURE_ABORTED, "INSTALL_FAILED_ABORTED: Session was abandoned", CODE_ABANDON, version)

    private fun refusDeLaProtection(session: Int, version: Int = VERSION) = compteRendu(
        session, PackageInstaller.STATUS_FAILURE_ABORTED,
        "INSTALL_FAILED_VERIFICATION_FAILURE: Install not allowed for file:///data/app/vmdl$session.tmp", CODE_VERIFICATION, version,
    )

    private fun refusDUnePersonne(session: Int, version: Int = VERSION) =
        compteRendu(session, PackageInstaller.STATUS_FAILURE_ABORTED, "INSTALL_FAILED_ABORTED: User rejected permissions", CODE_ABANDON, version)

    private fun echecs() = memoire.getInt("failures", 0)
    private fun marques() = memoire.contains("installing_version") to memoire.contains("install_started")

    // --- Le défaut : l'abandon d'une ancienne session comptait contre l'essai en cours ----

    @Test fun lAbandonDUneAncienneSessionNeToucheRienDeLEssaiEnCours() {
        essaiEnCours(session = 42)
        val avant = memoire.all.toMap()
        abandon(session = 41)
        assertEquals("ni échec compté, ni attente, ni marque effacée, ni état changé", avant, memoire.all.toMap())
    }

    @Test fun lAbandonDUneAncienneSessionArriveApresLaReponseNeComptePasDeuxFois() {
        essaiEnCours(session = 42)
        refusDeLaProtection(session = 42)
        assertEquals(1, echecs())
        val attente = memoire.getLong("retry_at", 0L)
        abandon(session = 41)
        assertEquals("un seul essai, un seul échec", 1, echecs())
        assertEquals("l'attente avant le prochain essai ne bouge pas", attente, memoire.getLong("retry_at", 0L))
    }

    @Test fun unCompteRenduPendantQueLeNouvelEssaiSePrepareNeCompteDePersonne() {
        // Anciennes sessions abandonnées, nouvelle session pas encore créée.
        essaiEnCours(session = 41)
        memoire.edit().remove("session_id").commit()
        val avant = memoire.all.toMap()
        abandon(session = 41)
        compteRendu(session = null, statut = PackageInstaller.STATUS_FAILURE_ABORTED)
        assertEquals(avant, memoire.all.toMap())
    }

    // --- Contrôle : la session en cours, elle, compte toujours -----------------------------

    @Test fun leRefusDeLaSessionEnCoursEstCompte() {
        essaiEnCours(session = 42)
        refusDeLaProtection(session = 42)
        assertEquals(1, echecs())
        assertEquals("l'essai n'est plus en cours", false to false, marques())
        assertTrue("un nouvel essai est prévu", memoire.getLong("retry_at", 0L) > System.currentTimeMillis())
        assertFalse("aucune confirmation n'a été demandée", memoire.getInt("user_action_prompts", 0) > 0)
        // Android n'a plus rien à dire de cette session : un second compte rendu ne compte pas.
        abandon(session = 42)
        assertEquals(1, echecs())
    }

    @Test fun uneConfirmationDemandeePuisRefuseeCompteUnSeulEchecEtNeHarcelePas() {
        essaiEnCours(session = 42)
        compteRendu(session = 42, statut = PackageInstaller.STATUS_PENDING_USER_ACTION)
        assertEquals("demander n'est pas un échec", 0, echecs())
        assertEquals(1, memoire.getInt("user_action_prompts", 0))
        // La personne touche « Annuler » : la réponse vient de la MÊME session.
        val avant = System.currentTimeMillis()
        refusDUnePersonne(session = 42)
        assertEquals(1, echecs())
        assertTrue("pas de nouvelle demande dans la minute", memoire.getLong("retry_at", 0L) >= avant + UpdatePolicy.USER_ACTION_RETRY_MS)
    }

    @Test fun uneReponseTardiveNAjoutePasUnSecondEchec() {
        essaiEnCours(session = 42)
        AppUpdater.recordLostInstall(contexte, System.currentTimeMillis())
        assertEquals("aucune réponse à temps : un échec", 1, echecs())
        assertEquals(false to false, marques())
        val attente = memoire.getLong("retry_at", 0L)
        refusDeLaProtection(session = 42)
        assertEquals("même essai, même échec", 1, echecs())
        assertTrue("l'attente suit la vraie raison", memoire.getLong("retry_at", 0L) > attente)
    }

    // --- Ce que l'enfant voit ----------------------------------------------------------------

    private val notifications = contexte.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private fun affichee(numero: Int): Notification? = shadowOf(notifications).getNotification(numero)
    private fun avisDeBlocage() = affichee(NotificationIds.APP_UPDATE_BLOCKED)

    @Test fun lEnfantEstPrevenuUneFoisParVersionQuandLaProtectionRefuse() {
        essaiEnCours(session = 42)
        refusDeLaProtection(session = 42)
        val avis = avisDeBlocage()
        assertNotNull("l'enfant est prévenu", avis)
        assertEquals("canal « Mises à jour » : discret, sans son", "app_updates", avis!!.channelId)
        assertEquals(contexte.getString(R.string.update_blocked_title), avis.extras.getCharSequence(Notification.EXTRA_TITLE).toString())

        // Il l'efface ; le nouvel essai, 30 min après, est refusé de la même façon.
        notifications.cancel(NotificationIds.APP_UPDATE_BLOCKED)
        essaiEnCours(session = 43)
        refusDeLaProtection(session = 43)
        assertNull("une seule fois pour cette version", avisDeBlocage())

        essaiEnCours(session = 44, version = VERSION + 1)
        refusDeLaProtection(session = 44, version = VERSION + 1)
        assertNotNull("nouvelle version : prévenu de nouveau", avisDeBlocage())
    }

    @Test fun seulUnRefusDeLaProtectionEstAnnonce() {
        essaiEnCours(session = 42)
        refusDUnePersonne(session = 42)
        essaiEnCours(session = 43)
        abandon(session = 43)
        essaiEnCours(session = 44)
        refusDeLaProtection(session = 41)
        assertNull("ni un « non » donné sur le téléphone, ni un abandon, ni une ancienne session", avisDeBlocage())
    }

    @Test fun unAvisQuiNaPasPuSAfficherNestPasTenuPourDit() {
        shadowOf(notifications).setNotificationsEnabled(false)
        essaiEnCours(session = 42)
        refusDeLaProtection(session = 42)
        assertNull(avisDeBlocage())
        shadowOf(notifications).setNotificationsEnabled(true)
        essaiEnCours(session = 43)
        refusDeLaProtection(session = 43)
        assertNotNull("dit au refus suivant", avisDeBlocage())
    }

    @Test fun lAvisDeBlocageDisparaitUneFoisLaMiseAJourFaite() {
        essaiEnCours(session = 42)
        refusDeLaProtection(session = 42)
        AppUpdater.onPackageReplaced(contexte)
        assertNull(avisDeBlocage())
        assertNotNull("remplacé par « a été mise à jour »", affichee(NotificationIds.APP_UPDATED))
    }

    @Test fun laDemandeDeConfirmationDisparaitQuandAndroidFermeSaSession() {
        essaiEnCours(session = 42)
        compteRendu(session = 42, statut = PackageInstaller.STATUS_PENDING_USER_ACTION, ecranDAndroid = Intent("essai.CONFIRMER"))
        assertNotNull("« Touche pour installer la mise à jour »", affichee(NotificationIds.APP_UPDATE_ACTION))
        abandon(session = 42)
        assertNull("un appui n'ouvrirait plus rien", affichee(NotificationIds.APP_UPDATE_ACTION))
    }

    // --- Lancement d'un essai : l'ordre des étapes ------------------------------------------

    /** Exécute tout de suite ce qu'on lui confie : la mémoire est lue à l'instant même de l'étape. */
    private class SurLeChamp : Handler(Looper.getMainLooper()) {
        override fun sendMessageAtTime(msg: Message, uptimeMillis: Long): Boolean {
            dispatchMessage(msg)
            return true
        }
    }

    /** Ce que l'app a en mémoire à l'instant où une session est abandonnée, ou validée (`commit`). */
    private data class Etape(val session: Int, val validee: Boolean, val enCours: Int?, val version: Int)

    private fun noterLesEtapes(vues: MutableList<Etape>, action: () -> Unit) {
        val temoin = object : PackageInstaller.SessionCallback() {
            override fun onCreated(sessionId: Int) = Unit
            override fun onBadgingChanged(sessionId: Int) = Unit
            override fun onActiveChanged(sessionId: Int, active: Boolean) = Unit
            override fun onProgressChanged(sessionId: Int, progress: Float) = Unit
            override fun onFinished(sessionId: Int, success: Boolean) {
                val enCours = if (memoire.contains("session_id")) memoire.getInt("session_id", 0) else null
                vues += Etape(sessionId, success, enCours, memoire.getInt("installing_version", 0))
            }
        }
        val installateur = contexte.packageManager.packageInstaller
        installateur.registerSessionCallback(temoin, SurLeChamp())
        try {
            action()
        } finally {
            installateur.unregisterSessionCallback(temoin)
        }
    }

    private fun ancienneSession(): Int = contexte.packageManager.packageInstaller.createSession(
        PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(contexte.packageName) },
    )

    private fun manifeste(version: Int) =
        UpdatePolicy.Manifest(version, "0.1.0 (build $version)", "https://exemple.fr/app-$version.apk", "a".repeat(64), 3L, null)

    @Test fun lAncienneSessionNEstPlusEnCoursQuandElleEstAbandonnee() {
        val ancienne = ancienneSession()
        essaiEnCours(ancienne)
        val apk = File(contexte.noBackupFilesDir, "essai.apk").apply { writeText("apk") }
        val etapes = mutableListOf<Etape>()
        noterLesEtapes(etapes) { AppUpdater.install(contexte, apk, manifeste(VERSION + 1)) }

        assertEquals("abandon de l'ancienne, puis validation de la nouvelle : $etapes", 2, etapes.size)
        assertEquals(Etape(ancienne, validee = false, enCours = null, version = VERSION + 1), etapes[0])
        val nouvelle = etapes[1].session
        assertNotEquals(ancienne, nouvelle)
        assertEquals(
            "l'identifiant est mémorisé AVANT que la session parte : la réponse peut être immédiate",
            Etape(nouvelle, validee = true, enCours = nouvelle, version = VERSION + 1), etapes[1],
        )
        assertEquals("l'essai attend la réponse d'Android", true to true, marques())
        assertEquals(0, echecs())
    }

    @Test fun uneSessionImpossibleAPreparerNEstPlusEnCoursQuandElleEstAbandonnee() {
        val absent = File(contexte.noBackupFilesDir, "absent.apk")
        val etapes = mutableListOf<Etape>()
        assertThrows(FileNotFoundException::class.java) {
            noterLesEtapes(etapes) { AppUpdater.install(contexte, absent, manifeste(VERSION)) }
        }
        // L'appelant compte l'échec : le compte rendu de cet abandon ne doit pas en ajouter un.
        assertEquals(listOf(false to null), etapes.map { it.validee to it.enCours })
        assertTrue("aucune session ne reste ouverte", contexte.packageManager.packageInstaller.mySessions.isEmpty())
    }

    private companion object {
        const val VERSION = 900
        /** Codes internes d'Android (PackageManager) : INSTALL_FAILED_ABORTED et INSTALL_FAILED_VERIFICATION_FAILURE. */
        const val CODE_ABANDON = -115
        const val CODE_VERIFICATION = -22
    }
}
