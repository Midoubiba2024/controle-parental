package fr.controleparental.child.service

import android.app.Application
import android.content.Intent
import android.content.pm.PackageInfo
import android.provider.Settings
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

/**
 * Migration fr.controleparental.child -> fr.coconfamilial.enfant :
 * détecte la présence simultanée de l'ancienne application afin de bloquer l'appairage
 * et d'ouvrir directement sa fiche système (ACTION_APPLICATION_DETAILS_SETTINGS, sans
 * demander REQUEST_DELETE_PACKAGES).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LegacyAppGuardTest {

    @Test
    fun detecteAncienneApplicationPresenteEtOuvreSaFicheSysteme() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        assertEquals("fr.coconfamilial.enfant", app.packageName)

        // Sans l'ancienne application : rien à signaler.
        assertFalse(LegacyAppGuard.isLegacyInstalled(app))

        // Si l'ancienne application est encore installée pendant la bascule : détectée aussitôt.
        val shadowPm = Shadows.shadowOf(app.packageManager)
        val legacyInfo = PackageInfo().apply { packageName = LegacyAppGuard.LEGACY_PACKAGE }
        shadowPm.installPackage(legacyInfo)
        assertTrue(LegacyAppGuard.isLegacyInstalled(app))

        // Intention réellement lancée par MainActivity : fiche système (fonctionne sans REQUEST_DELETE_PACKAGES),
        // dans sa propre tâche (FLAG_ACTIVITY_NEW_TASK) afin qu'elle ne reste pas coincée au-dessus de MainActivity
        // après désinstallation de l'ancienne appli (constaté sur Android 14 / SpaActivity).
        val details = LegacyAppGuard.detailsIntent()
        assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, details.action)
        assertEquals("package:fr.controleparental.child", details.dataString)
        assertTrue(
            "FLAG_ACTIVITY_NEW_TASK requis pour ne pas empiler Settings dans la tâche de l'appli",
            (details.flags and Intent.FLAG_ACTIVITY_NEW_TASK) != 0,
        )
    }
}
