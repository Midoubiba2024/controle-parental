package fr.controleparental.child.ui

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.R
import fr.controleparental.child.ui.components.SosSection
import fr.controleparental.child.ui.components.TAG_EMERGENCY_TEXT
import fr.controleparental.child.ui.components.TAG_SOS_TEXT
import fr.controleparental.child.ui.model.SosUi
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
 * LOT 36 — Pendant l'envoi d'un SOS, l'appel d'urgence (112) garde EXACTEMENT sa place et sa
 * taille, et « 112 » n'est jamais coupé : l'enfant peut l'appeler au même endroit, sans attendre.
 * Le mot « Envoi… », plus large que « SOS », écrasait le bouton voisin en grand texte.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class UrgencePendantEnvoiTest {

    @get:Rule
    val compose = createComposeRule()

    private var envoi by mutableStateOf(false)
    private var tailleTexte by mutableStateOf(1f)
    private var jeune by mutableStateOf(false)

    private fun texte(id: Int) = ApplicationProvider.getApplicationContext<Context>().getString(id)

    private fun afficher(contenu: @Composable () -> Unit) = compose.setContent {
        ChildTheme {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, tailleTexte)) {
                Column(Modifier.fillMaxSize()) { contenu() }
            }
        }
    }

    private fun noeud(repere: String) = compose.onNodeWithTag(repere, useUnmergedTree = true).fetchSemanticsNode()

    /** Place et taille, même pour ce qui sortirait de l'écran (rien n'est rogné par la mesure). */
    private fun cadre(repere: String): Rect = noeud(repere).let { n -> Rect(n.positionInRoot, Size(n.size.width.toFloat(), n.size.height.toFloat())) }

    /** Les lignes d'un texte, telles qu'elles sont écrites à l'écran. */
    private fun lignes(repere: String): List<String> {
        val mesures = mutableListOf<TextLayoutResult>()
        noeud(repere).config[SemanticsActions.GetTextLayoutResult].action!!(mesures)
        val m = mesures.single()
        return (0 until m.lineCount).map { m.layoutInput.text.text.substring(m.getLineStart(it), m.getLineEnd(it)).trim() }
    }

    /** Ce qu'un lecteur d'écran trouve dans le bouton : la place gardée ne doit pas s'y entendre. */
    private fun motsLus(bouton: String) = compose.onNodeWithTag(bouton).fetchSemanticsNode().config[SemanticsProperties.Text].map { it.text }

    /**
     * De « au repos » à « envoi en cours » : le 112 et le bouton SOS ne changent ni de place ni de
     * taille, et le bouton SOS dit [pendant]. En paysage, le groupe plus court se recentre.
     */
    private fun rienNeBouge(quoi: String, boutonSos: String, pendant: List<Int>) {
        envoi = false
        compose.waitForIdle()
        val avant = listOf("urgence-bouton", boutonSos).associateWith(::cadre)
        val titreAvant = cadre(TAG_SOS_TEXT)
        val ecritAvant = lignes(TAG_EMERGENCY_TEXT)
        val explication = lignes("explication-urgence")
        assertEquals(texte(R.string.sos_button_big), lignes(TAG_SOS_TEXT).single())
        envoi = true
        compose.waitForIdle()
        assertEquals("$quoi : le bouton a changé de place ou de taille pendant l'envoi", avant, listOf("urgence-bouton", boutonSos).associateWith(::cadre))
        val titre = cadre(TAG_SOS_TEXT)
        if (ApplicationProvider.getApplicationContext<Context>().resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE) {
            assertEquals(titreAvant.size, titre.size)
            assertEquals(titreAvant.top, titre.top, 0f)
            assertEquals("$quoi : SOS Envoi… doit être centré", cadre(boutonSos).center.x,
                (titre.left + cadre("explication-sos").right) / 2f, 1f)
        } else {
            assertEquals(titreAvant, titre)
        }
        assertEquals(explication, lignes("explication-urgence"))
        assertEquals(texte(R.string.sos_button_big), lignes(TAG_SOS_TEXT).single())
        assertEquals(texte(R.string.sos_sending), lignes("explication-sos").single())
        assertEquals("$quoi : l'appel d'urgence s'écrit autrement pendant l'envoi", ecritAvant, lignes(TAG_EMERGENCY_TEXT))
        assertTrue("$quoi : « 112 » est coupé : $ecritAvant", ecritAvant.any { "112" in it })
        // Et l'envoi se voit, en entier, dans le bouton.
        val (mot, bouton) = cadre("explication-sos") to cadre(boutonSos)
        assertTrue("$quoi : le mot dépasse du bouton ($mot dans $bouton)", bouton.contains(mot.topLeft) && mot.right <= bouton.right && mot.bottom <= bouton.bottom)
        // Android ne transmet que le PREMIER texte d'un bouton : tout doit tenir dans un seul.
        val (mot1, mot2) = pendant.map(::texte)
        val attendu = ApplicationProvider.getApplicationContext<Context>().getString(R.string.sos_button_spoken, mot1, mot2)
        assertEquals("$quoi : mots du bouton SOS", listOf(attendu), motsLus(boutonSos))
    }

    private fun blocDeLAccueil() {
        afficher { SosSection(SosUi(busy = envoi), ChildActions.NONE, jeune, Modifier.padding(horizontal = 20.dp)) }
        for (profil in listOf(true, false)) for (t in listOf(1f, 1.15f, 1.3f, 1.5f, 1.8f, 2f)) {
            jeune = profil
            tailleTexte = t
            rienNeBouge("accueil ${if (profil) "du jeune enfant" else "du préado"}, texte à ${(t * 100).toInt()} %", "sos-bouton", listOf(R.string.sos_button_big, R.string.sos_sending))
        }
    }

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun paysagePendantEnvoi() = blocDeLAccueil()

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun `accueil, téléphone étroit - le 112 ne bouge pas pendant l'envoi`() = blocDeLAccueil()

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `accueil, téléphone ordinaire - le 112 ne bouge pas pendant l'envoi`() = blocDeLAccueil()
}
