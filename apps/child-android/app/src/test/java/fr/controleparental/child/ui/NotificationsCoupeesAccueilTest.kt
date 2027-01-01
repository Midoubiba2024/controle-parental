package fr.controleparental.child.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.NotificationsOffBanner
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.SosUi
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Notifications coupées : le bouton qui rétablit la supervision visible est à l'écran SANS défiler,
 * même quand la carte d'un SOS terminé est encore là (vu sur Android 15 le 1er janvier 2027 : la
 * carte le repoussait sous la barre des secours). Un SOS en cours, lui, reste avant tout le reste.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class NotificationsCoupeesAccueilTest {

    @get:Rule
    val compose = createComposeRule()

    private fun noeud(repere: String) = compose.onNodeWithTag(repere, useUnmergedTree = true).fetchSemanticsNode()

    private fun verifier(format: String) {
        var etat by mutableStateOf(ScreenFixtures.state())
        compose.setContent {
            ChildTheme {
                ChildApp(
                    etat, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {},
                    topBanner = { NotificationsOffBanner {} },
                )
            }
        }
        for (profil in AgeProfile.entries) {
            for ((cas, sos) in listOf("sans-sos" to SosUi(), "sos-termine" to ScreenFixtures.sosTermine)) {
                etat = ScreenFixtures.state(profile = profil, sos = sos).copy(supervisionVisible = false)
                compose.waitForIdle()
                compose.onRoot().captureRoboImage("build/outputs/roborazzi/notifications-coupees-$format-${profil.name.lowercase()}-$cas.png")
                val bouton = noeud("notifications-retablir")
                val place = bouton.boundsInRoot
                val barre = noeud("barre-secours").boundsInRoot
                val detail = "$format $profil $cas : bouton $place (hauteur ${bouton.size.height}), barre $barre"
                assertTrue("Le bouton n'est pas entier à l'écran, $detail", bouton.size.height > 0 && place.height >= bouton.size.height - 1f)
                assertTrue("Le bouton passe sous la barre, $detail", place.bottom <= barre.top + 1f)
            }
            etat = ScreenFixtures.state(profile = profil, sos = ScreenFixtures.sosAvecComplements).copy(supervisionVisible = false)
            compose.waitForIdle()
            assertTrue("$format $profil : un SOS en cours doit rester avant le bandeau",
                noeud("etat-sos").positionInRoot.y < noeud("notifications-retablir").positionInRoot.y)
        }
    }

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
    fun telephoneOrdinaire() = verifier("360")

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
    fun petitTelephone() = verifier("320")
}
