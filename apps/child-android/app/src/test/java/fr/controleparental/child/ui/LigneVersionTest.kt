package fr.controleparental.child.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import fr.controleparental.child.Config as Reglages
import fr.controleparental.child.ui.components.ShortVersionLine
import fr.controleparental.child.ui.components.VersionLine
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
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
 * LOT 36 — « Appli enfant v345 » en haut à gauche des quatre onglets, sur UNE ligne, sans JAMAIS
 * recouvrir ni décaler le SOS et l'appel d'urgence (112), qui sont sur l'accueil (« entiers et
 * lisibles » : SosToujoursVisibleTest et PagesDroitsSosVisibleTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class LigneVersionTest {

    @get:Rule
    val compose = createComposeRule()

    private class Gestes : ChildActions {
        val faits = mutableListOf<String>()
        override fun sos() { faits += "sos" }
        override fun dial(number: String?) { faits += "composeur $number" }
    }

    private val gestes = Gestes()
    private var etat by mutableStateOf(ScreenFixtures.state())
    private var onglet by mutableStateOf(ChildTab.HOME)

    private fun ChildUiState.version(numero: Int) = copy(settings = settings.copy(versionCode = numero))

    private fun afficher(tailleTexte: Float) {
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, tailleTexte)) {
                    ChildApp(etat, gestes, onglet, onTab = { onglet = it }, onSosCardVisible = {})
                }
            }
        }
    }

    private fun noeuds(repere: String) = compose.onAllNodesWithTag(repere, useUnmergedTree = true).fetchSemanticsNodes()

    private fun textes(repere: String) = noeuds(repere).flatMap { n -> n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } }

    /** Place dans la page, même pour ce qui sort de l'écran (rien n'est rogné par la mesure). */
    private fun cadre(repere: String): Rect = noeuds(repere).single().let { n ->
        Rect(n.positionInRoot, Size(n.size.width.toFloat(), n.size.height.toFloat()))
    }

    private fun lignes(repere: String): Int {
        val out = mutableListOf<TextLayoutResult>()
        noeuds(repere).single().config[SemanticsActions.GetTextLayoutResult].action!!(out)
        return out.single().lineCount
    }

    // --- Présente partout, une seule fois ------------------------------------------------

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `une ligne courte par onglet, la date d'édition dans Réglages seulement`() {
        afficher(1f)
        for (profil in listOf(AgeProfile.YOUNG_CHILD, AgeProfile.PRETEEN)) for (t in ChildTab.entries) {
            etat = ScreenFixtures.state(profile = profil).version(345)
            onglet = t
            compose.waitForIdle()
            assertEquals("$profil, $t", listOf("Appli enfant v345"), textes("version-appli"))
            assertEquals("$profil, $t : forme longue", if (t == ChildTab.SETTINGS) listOf("Version 345") else emptyList<String>(),
                textes("version-appli-detail"))
        }
    }

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `une seule ligne aussi sur l'écran d'accord ouvert tout seul et dans « Mon journal »`() {
        afficher(1f)
        for (page in listOf(ComplianceFixtures.assent(young = true), ComplianceFixtures.journalPage)) for (t in listOf(ChildTab.HOME, ChildTab.SHARED)) {
            etat = ComplianceFixtures.with(ScreenFixtures.state(), page).version(345)
            onglet = t
            compose.waitForIdle()
            assertEquals("${page.page}, $t", listOf("Appli enfant v345"), textes("version-appli"))
        }
    }

    // --- En haut de la page ------------------------------------------------------------------

    /** Hors de l'accueil : la version est la première ligne, sur une seule ligne, rien ne la recouvre. */
    private fun premiereLigne(tailleTexte: Float) {
        val accord = ComplianceFixtures.with(ScreenFixtures.state(), ComplianceFixtures.assent(young = false))
        val ecrans = listOf(ChildTab.RULES, ChildTab.SHARED, ChildTab.SETTINGS).map { it to ScreenFixtures.state() } + (ChildTab.HOME to accord)
        afficher(tailleTexte)
        for ((t, base) in ecrans) {
            onglet = t
            etat = base.version(345)
            compose.waitForIdle()
            assertEquals("$t : une seule ligne", 1, lignes("version-appli"))
            val version = noeuds("version-appli").single()
            assertTrue("$t : la version est coupée (${version.boundsInRoot}, ${version.size})", version.boundsInRoot.height >= version.size.height - 1f)
            val hauts = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true).fetchSemanticsNodes()
                .filter { it.id != version.id && it.boundsInRoot.height > 0f }.map { it.boundsInRoot.top }
            assertTrue("$t : un texte est écrit au-dessus de la version, ou dessus", hauts.all { it >= version.boundsInRoot.bottom - 1f })
        }
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun `téléphone étroit, texte deux fois plus grand - la version en première ligne`() = premiereLigne(2f)

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun `paysage, texte deux fois plus grand - la version en première ligne`() = premiereLigne(2f)

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `téléphone ordinaire - la version en première ligne`() = premiereLigne(1f)

    /** Accueil : la version ne touche jamais le SOS ni le 112, et un vrai appui les atteint. */
    private fun accueil(tailleTexte: Float, versionDAbord: Boolean) {
        etat = ScreenFixtures.state().version(345)
        afficher(tailleTexte)
        compose.waitForIdle()
        val version = cadre("version-appli")
        for (repere in listOf("sos-bouton", "urgence-bouton")) {
            val bouton = cadre(repere)
            assertTrue("$repere $bouton, version $version", if (versionDAbord) version.bottom <= bouton.top else version.top >= bouton.bottom)
        }
        compose.onNodeWithTag("sos-bouton").performClick()
        compose.onNodeWithTag("urgence-bouton").performClick()
        assertEquals(listOf("sos", "composeur ${Reglages.EMERGENCY_NUMBER}"), gestes.faits)
    }

    @Test @Config(qualifiers = "w360dp-h640dp")
    fun `accueil - la version en première ligne, puis le bonjour, le SOS et le 112`() = accueil(1f, versionDAbord = true)

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun `accueil étroit, texte deux fois plus grand - le SOS et le 112 d'abord`() = accueil(2f, versionDAbord = false)

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun `accueil en paysage - le SOS et le 112 d'abord`() = accueil(1f, versionDAbord = false)

    /**
     * Accueil : la ligne courte prend la place de l'ancienne ligne, au même endroit de la page que
     * le bonjour. Une ligne au plus haut de la page, jamais plus haute que l'ancienne (qui passait
     * à deux lignes en grand texte) : le bloc SOS ne descend donc pas.
     */
    private fun accueilPasPlusBas(tailleTexte: Float, largeur: Int) {
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, tailleTexte)) {
                    Column(Modifier.width((largeur - 40).dp)) {
                        ShortVersionLine(345)
                        VersionLine(345, "2026-12-10T22:40:00Z")
                    }
                }
            }
        }
        assertEquals("une seule ligne", 1, lignes("version-appli"))
        val courte = cadre("version-appli").height
        val ancienne = cadre("version-appli-detail").height
        assertTrue("ligne courte $courte px, ancienne ligne $ancienne px", courte <= ancienne)
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun `accueil étroit, texte deux fois plus grand - le bloc SOS ne descend pas`() = accueilPasPlusBas(2f, 320)

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `accueil ordinaire - le bloc SOS ne descend pas`() = accueilPasPlusBas(1f, 360)

    // --- Place insuffisante ----------------------------------------------------------------

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun `place insuffisante - « v345 » seul, sur une ligne, sans être coupé`() {
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    Column(Modifier.width(120.dp)) { ShortVersionLine(345) }
                }
            }
        }
        assertEquals(listOf("v345"), textes("version-appli"))
        assertEquals(1, lignes("version-appli"))
    }

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `numéro inconnu - aucune ligne`() {
        etat = ScreenFixtures.state().version(0)
        afficher(1f)
        assertEquals(0, noeuds("version-appli").size)
    }
}
