package fr.controleparental.child.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Le temps d'écran a UNE présentation : la fleur, le temps restant, la limite. Tant que le temps
 * utilisé n'est pas connu, seuls les mots changent. Avant, la fleur disparaissait et une autre carte
 * prenait sa place, plusieurs fois par minute (signalé par un parent le 01/01/2027).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class TempsRestantStableTest {

    @get:Rule
    val compose = createComposeRule()

    private fun place(repere: String): Rect =
        compose.onNodeWithTag(repere, useUnmergedTree = true).fetchSemanticsNode().let { Rect(it.positionInRoot, androidx.compose.ui.geometry.Size(1f, it.size.height.toFloat())) }

    private fun verifier(format: String) {
        var etat by mutableStateOf(ScreenFixtures.state())
        compose.setContent {
            ChildTheme { ChildApp(etat, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) }
        }
        for (profil in AgeProfile.entries) {
            val connu = ScreenFixtures.state(profile = profil)
            etat = connu
            compose.waitForIdle()
            val avant = listOf("horizon", "temps-restant").associateWith(::place)

            etat = connu.copy(today = connu.today.copy(remainingMinutes = null))
            compose.waitForIdle()
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/temps-en-calcul-$format-${profil.name.lowercase()}.png")
            for ((repere, attendu) in avant) {
                val obtenu = place(repere)
                assertEquals("$format $profil : « $repere » a bougé", attendu.top, obtenu.top, 1f)
                assertEquals("$format $profil : « $repere » a changé de hauteur", attendu.height, obtenu.height, 1f)
            }
            compose.onNodeWithTag("temps-restant", useUnmergedTree = true).assertContentDescriptionContains("Calcul du temps restant", substring = true)

            etat = connu.copy(today = connu.today.copy(remainingMinutes = 0, earlierMinutes = 84))
            compose.waitForIdle()
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/temps-avant-installation-$format-${profil.name.lowercase()}.png")
            compose.onAllNodesWithText("avant la nouvelle installation", substring = true).assertCountEquals(1)
            assertTrue("$format $profil : aucun autre appareil à annoncer",
                compose.onAllNodesWithText("autre appareil", substring = true).fetchSemanticsNodes().isEmpty())
        }
    }

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
    fun telephoneOrdinaire() = verifier("360")

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
    fun petitTelephone() = verifier("320")
}
