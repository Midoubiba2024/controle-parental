package fr.controleparental.child.ui

import android.content.Context
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.R
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * LOT 30 — L'enfant SAIT que le relevé part chaque minute quand ses parents ont leur
 * application ouverte : phrase permanente dans « Mes données », et ligne « En ce moment… »
 * seulement pendant que c'est vrai, à la place de la fréquence choisie (jamais les deux).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w400dp-h860dp-xhdpi")
class DirectTransparenceTest {

    @get:Rule
    val compose = createComposeRule()

    /** Agrandissement du texte (réglage d'accessibilité du téléphone). */
    private var grandTexte by mutableStateOf(1f)

    private fun phrase(texte: Int): String = ApplicationProvider.getApplicationContext<Context>().getString(texte)

    private fun nombre(texte: Int): Int = nombre(phrase(texte))

    private fun nombre(phrase: String): Int =
        compose.onAllNodesWithText(phrase, useUnmergedTree = true).fetchSemanticsNodes().size

    /** « Tes parents reçoivent un relevé environ toutes les 15 minutes. » */
    private val frequenceChoisie: String
        get() = ApplicationProvider.getApplicationContext<Context>().resources
            .getQuantityString(R.plurals.report_cadence_every_minutes, 15, 15)

    private fun afficher(enDirect: Boolean) {
        val base = ScreenFixtures.state()
        val state = base.copy(shared = base.shared.copy(directNow = enDirect))
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, grandTexte)) {
                    ChildApp(state, ChildActions.NONE, ChildTab.SHARED, onTab = {}, sosCardFraction = 1f, onSosCardVisible = {})
                }
            }
        }
        compose.waitForIdle()
    }

    @Test fun consoleFermeeLaFrequenceChoisieEtLaPhrasePermanente() {
        afficher(enDirect = false)
        assertEquals("fréquence choisie par les parents", 1, nombre(frequenceChoisie))
        assertEquals("phrase permanente", 1, nombre(R.string.report_direct_rule))
        assertEquals("rien n'est affirmé sur le moment présent", 0, nombre(R.string.report_direct_now))
    }

    @Test fun consoleOuverteUneSeuleFrequenceCelleDuMoment() {
        afficher(enDirect = true)
        assertEquals("« En ce moment… chaque minute »", 1, nombre(R.string.report_direct_now))
        assertEquals("« toutes les 15 minutes » serait faux en ce moment", 0, nombre(frequenceChoisie))
        assertEquals("phrase permanente", 1, nombre(R.string.report_direct_rule))
    }

    /** Les deux phrases s'atteignent en faisant défiler ; captures jointes à celles du LOT 16. */
    @Test fun lesDeuxPhrasesSeLisentMemeEnGrandTexte() {
        afficher(enDirect = true)
        for (taille in listOf(100, 200)) {
            grandTexte = taille / 100f
            compose.waitForIdle()
            for (texte in listOf(R.string.report_direct_rule, R.string.report_direct_now)) {
                compose.onNodeWithText(phrase(texte), useUnmergedTree = true).performScrollTo().assertIsDisplayed()
            }
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/partage-en-direct-clair-$taille.png")
        }
    }
}
