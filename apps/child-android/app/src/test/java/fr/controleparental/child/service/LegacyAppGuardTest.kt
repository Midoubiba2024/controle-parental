package fr.controleparental.child.service

import android.app.Application
import android.content.Intent
import android.content.pm.PackageInfo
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
 * détecte la présence simultanée de l'ancienne application afin d'inviter à la retirer
 * (évite deux services de supervision et deux filtres VPN en conflit).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LegacyAppGuardTest {

    @Test
    fun detecteAncienneApplicationPresenteEtProposeSaDesinstallation() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        assertEquals("fr.coconfamilial.enfant", app.packageName)

        // Sans l'ancienne application : rien à signaler.
        assertFalse(LegacyAppGuard.isLegacyInstalled(app))

        // Si l'ancienne application est encore installée pendant la bascule : détectée aussitôt.
        val shadowPm = Shadows.shadowOf(app.packageManager)
        val legacyInfo = PackageInfo().apply { packageName = LegacyAppGuard.LEGACY_PACKAGE }
        shadowPm.installPackage(legacyInfo)
        assertTrue(LegacyAppGuard.isLegacyInstalled(app))

        val uninstall = LegacyAppGuard.uninstallIntent()
        assertEquals(Intent.ACTION_DELETE, uninstall.action)
        assertEquals("package:fr.controleparental.child", uninstall.dataString)
    }
}
