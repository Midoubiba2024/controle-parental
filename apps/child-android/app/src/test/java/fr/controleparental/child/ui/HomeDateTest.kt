package fr.controleparental.child.ui

import android.content.Context
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.theme.ChildTheme
import java.time.LocalDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class HomeDateTest {
    @get:Rule val compose = createComposeRule()

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
    fun petitEcran() = verifier(320)

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
    fun ecranOrdinaire() = verifier(360)

    @Test @Config(qualifiers = "fr-rFR-w400dp-h860dp-xhdpi")
    fun grandEcran() = verifier(400)

    private fun mesure(tag: String): TextLayoutResult {
        val node = compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode()
        val out = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action!!(out)
        return out.single().also { assertFalse(tag, it.multiParagraph.didExceedMaxLines) }
    }

    private fun verifier(largeur: Int) {
        val contexte = ApplicationProvider.getApplicationContext<Context>()
        val heure = UiText.TimeOfDay(15 * 60 + 10).resolve(contexte)
        val depart = ScreenFixtures.state()
        var date by mutableStateOf(depart.today.localTime)
        var zoom by mutableStateOf(1f)
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, zoom)) {
                    ChildApp(depart.copy(today = depart.today.copy(localTime = date)), ChildActions.NONE,
                        ChildTab.HOME, onTab = {}, onSosCardVisible = {})
                }
            }
        }
        // Régression du vendredi 1er janvier sur 360 dp. La forme longue reste à 400 dp.
        val janvier = mesure("date-affichee")
        if (largeur >= 360) assertEquals(1, janvier.lineCount)
        if (largeur == 360) assertEquals("Ven. 1 janv. · $heure", janvier.layoutInput.text.text)
        if (largeur == 400) assertEquals("Vendredi 1 janvier · $heure", janvier.layoutInput.text.text)

        date = LocalDateTime.of(2026, 9, 30, 15, 10)
        for (taille in listOf(1f, 2f)) {
            zoom = taille
            compose.onNodeWithTag("date-accueil").assertContentDescriptionEquals("Mercredi 30 septembre · $heure")
            val rendu = mesure("date-affichee")
            val texte = rendu.layoutInput.text.text
            assertTrue(texte, texte.startsWith("Mer.") && texte.contains("30 sept."))
            if (largeur == 320 && taille == 1f) assertEquals(2, rendu.lineCount)
            if (largeur >= 360 && taille == 1f) assertEquals(1, rendu.lineCount)
            when (rendu.lineCount) {
                1 -> assertEquals("Mer. 30 sept. · $heure", texte)
                2 -> assertEquals("Mer. 30 sept.\n$heure", texte)
                else -> error("Date mal découpée sur $largeur dp à $taille : $texte")
            }
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/date-accueil-$largeur-${(taille * 100).toInt()}.png")
        }
        for (taille in listOf(1f, 2f)) {
            zoom = taille
            val titre = compose.onNodeWithTag("titre-message-accueil")
            val horodatage = compose.onNodeWithTag("date-message-accueil")
            horodatage.performScrollTo()
            val haut = titre.fetchSemanticsNode().boundsInRoot
            val bas = horodatage.fetchSemanticsNode().boundsInRoot
            assertTrue("$haut et $bas", haut.height > 0f && bas.height > 0f && haut.bottom <= bas.top + 1f)
            val entete = mesure("titre-message-accueil")
            val stamp = mesure("date-message-accueil")
            assertEquals("Message de tes parents", entete.layoutInput.text.text)
            if (taille == 1f) assertEquals(1, entete.lineCount)
            assertEquals("le 01/01 à ${UiText.TimeOfDay(14 * 60 + 42).resolve(contexte)}", stamp.layoutInput.text.text)
            assertEquals(1, stamp.lineCount)
        }
    }
}
