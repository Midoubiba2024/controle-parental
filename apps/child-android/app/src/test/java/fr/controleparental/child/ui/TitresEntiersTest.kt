package fr.controleparental.child.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.R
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
 * Aucun titre n'est coupé au milieu d'un mot (vu le 1er janvier 2027 : « Analys / e de / bien-êt / re »,
 * l'état écrit à côté ne laissait que quelques lettres par ligne).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class TitresEntiersTest {

    @get:Rule
    val compose = createComposeRule()

    private fun verifier(format: String) {
        var etat by mutableStateOf(ScreenFixtures.state())
        var onglet by mutableStateOf(ChildTab.HOME)
        compose.setContent { ChildTheme { ChildApp(etat, ChildActions.NONE, onglet, onTab = {}, onSosCardVisible = {}) } }
        val coupes = mutableListOf<String>()
        var lus = 0
        for (profil in listOf(AgeProfile.YOUNG_CHILD, AgeProfile.PRETEEN)) for (page in ChildTab.entries) {
            etat = ScreenFixtures.state(profile = profil).let { s ->
                s.copy(shared = s.shared.copy(safety = s.shared.safety?.copy(analysisEnabled = false)))
            }
            onglet = page
            compose.waitForIdle()
            for (titre in compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading), useUnmergedTree = true).fetchSemanticsNodes()) {
                val mesures = mutableListOf<TextLayoutResult>()
                titre.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(mesures)
                val mesure = mesures.firstOrNull() ?: continue
                lus++
                val texte = mesure.layoutInput.text.text
                val lignes = (0 until mesure.lineCount).map { texte.substring(mesure.getLineStart(it), mesure.getLineEnd(it)) }
                // Une ligne finit après une espace ou un trait d'union, jamais après une lettre suivie d'une autre.
                val coupe = lignes.zipWithNext().any { (fin, debut) -> fin.last().isLetter() && debut.first().isLetter() }
                if (coupe) coupes += "$format $profil $page : ${lignes.joinToString(" / ")}"
            }
            if (profil == AgeProfile.PRETEEN && page == ChildTab.SHARED) {
                val analyse = ApplicationProvider.getApplicationContext<android.content.Context>().getString(R.string.safety_title)
                compose.onNodeWithText(analyse, useUnmergedTree = true).performScrollTo()
                compose.waitForIdle()
                compose.onRoot().captureRoboImage("build/outputs/roborazzi/bien-etre-titre-$format.png")
            }
        }
        assertTrue("aucun titre lu", lus > 10)
        assertEquals("titres coupés au milieu d'un mot", emptyList<String>(), coupes)
    }

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
    fun telephoneOrdinaire() = verifier("360")

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
    fun petitTelephone() = verifier("320")
}
