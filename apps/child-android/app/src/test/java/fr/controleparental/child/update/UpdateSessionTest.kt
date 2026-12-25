package fr.controleparental.child.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageInstaller
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    private fun compteRendu(session: Int?, statut: Int, message: String? = null, code: Int? = null, version: Int = VERSION) {
        val intention = Intent(contexte, UpdateStatusReceiver::class.java)
            .setAction(AppUpdater.ACTION_INSTALL_STATUS)
            .putExtra(AppUpdater.EXTRA_VERSION, version)
            .putExtra(PackageInstaller.EXTRA_STATUS, statut)
        if (session != null) intention.putExtra(PackageInstaller.EXTRA_SESSION_ID, session)
        if (message != null) intention.putExtra(PackageInstaller.EXTRA_STATUS_MESSAGE, message)
        if (code != null) intention.putExtra("android.content.pm.extra.LEGACY_STATUS", code)
        var traite = false
        val fin = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                traite = true
            }
        }
        contexte.sendOrderedBroadcast(intention, null, fin, null, 0, null, null)
        val limite = System.currentTimeMillis() + 30_000L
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

    // --- Contrôle : la session en cours, elle, compte toujours -----------------------------

    @Test fun leRefusDeLaSessionEnCoursEstCompte() {
        essaiEnCours(session = 42)
        refusDeLaProtection(session = 42)
        assertEquals(1, echecs())
        assertEquals("l'essai n'est plus en cours", false to false, marques())
        assertTrue("un nouvel essai est prévu", memoire.getLong("retry_at", 0L) > System.currentTimeMillis())
        assertFalse("aucune confirmation n'a été demandée", memoire.getInt("user_action_prompts", 0) > 0)
    }

    private companion object {
        const val VERSION = 900
        /** Codes internes d'Android (PackageManager) : INSTALL_FAILED_ABORTED et INSTALL_FAILED_VERIFICATION_FAILURE. */
        const val CODE_ABANDON = -115
        const val CODE_VERIFICATION = -22
    }
}
