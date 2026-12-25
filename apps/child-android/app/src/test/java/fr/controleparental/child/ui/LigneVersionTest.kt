package fr.controleparental.child.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import fr.controleparental.child.Config as Reglages
import fr.controleparental.child.ui.components.ShortVersionLine
import fr.controleparental.child.ui.components.VersionLine
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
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
 * LOT 36 — « Appli enfant v345 » en haut à gauche des quatre onglets, sans JAMAIS recouvrir,
 * réduire ni décaler le SOS et l'appel d'urgence (112) : téléphone étroit, paysage, texte à
 * 200 % et pendant un SOS compris. (« Entiers et lisibles » : SosToujoursVisibleTest et
 * PagesDroitsSosVisibleTest, inchangés.)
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
                    var part by remember { mutableStateOf<Float?>(null) }
                    ChildApp(etat, gestes, onglet, onTab = { onglet = it }, sosCardFraction = part, onSosCardVisible = { part = it })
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

    // --- Le SOS et le 112 ne bougent pas ---------------------------------------------------

    /** Hors de l'accueil : la barre SOS + 112 est la même, avec ou sans numéro de version. */
    private fun barreInchangee(tailleTexte: Float) {
        val reperes = listOf("barre-sos", "barre-sos-bouton", "urgence-bouton", "texte-sos", "texte-urgence")
        val accord = ComplianceFixtures.with(ScreenFixtures.state(), ComplianceFixtures.assent(young = false))
        val ecrans = listOf(ChildTab.RULES, ChildTab.SHARED, ChildTab.SETTINGS).map { it to ScreenFixtures.state() } + (ChildTab.HOME to accord)
        afficher(tailleTexte)
        for ((t, base) in ecrans) for (sos in listOf(SosUi(), SosUi(busy = true), ScreenFixtures.sosEnvoye)) {
            onglet = t
            etat = base.copy(sos = sos).version(0)
            compose.waitForIdle()
            assertEquals(0, noeuds("version-appli").size)
            val sans = reperes.associateWith(::cadre)
            etat = etat.version(345)
            compose.waitForIdle()
            assertEquals("$t, $sos : le SOS et le 112 ont bougé", sans, reperes.associateWith(::cadre))
            assertTrue("$t, $sos : la version est SOUS la barre", cadre("version-appli").top >= cadre("barre-sos").bottom)
            assertEquals("$t, $sos : une seule ligne", 1, lignes("version-appli"))
        }
        // Un vrai appui (à cet endroit de l'écran) les atteint : rien ne les recouvre.
        for (t in listOf(ChildTab.RULES, ChildTab.SHARED, ChildTab.SETTINGS)) {
            onglet = t
            etat = ScreenFixtures.state().version(345)
            compose.waitForIdle()
            gestes.faits.clear()
            compose.onNodeWithTag("barre-sos-bouton").performClick()
            compose.onNodeWithTag("urgence-bouton").performClick()
            assertEquals("$t", listOf("sos", "composeur ${Reglages.EMERGENCY_NUMBER}"), gestes.faits)
        }
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun `téléphone étroit, texte deux fois plus grand - la barre SOS et 112 ne bouge pas`() = barreInchangee(2f)

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun `paysage, texte deux fois plus grand - la barre SOS et 112 ne bouge pas`() = barreInchangee(2f)

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `téléphone ordinaire - la barre SOS et 112 ne bouge pas`() = barreInchangee(1f)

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

    @Test @Config(qualifiers = "w360dp-h640dp")
    fun `accueil - la version en première ligne, puis la barre SOS épinglée tout en haut une fois la page défilée`() {
        // Un message plus ancien : la page est assez longue pour que le bloc SOS sorte de l'écran.
        etat = ScreenFixtures.state(profile = AgeProfile.PRETEEN).version(345).let { it.copy(messages = it.messages + it.messages.first().copy(id = "m0")) }
        afficher(1f)
        onglet = ChildTab.RULES
        compose.waitForIdle()
        val placeDeLaBarre = cadre("barre-sos").topLeft
        onglet = ChildTab.HOME
        compose.waitForIdle()
        assertTrue("la version vient avant le bloc SOS", cadre("version-appli").bottom <= cadre("sos-bouton").top)
        assertEquals("bloc SOS entier : pas de barre", 0, noeuds("barre-sos").size)

        compose.onNodeWithTag("messages-precedents").performScrollTo()
        compose.waitForIdle()
        assertEquals("barre épinglée en haut, comme sur les autres onglets", placeDeLaBarre, cadre("barre-sos").topLeft)
        gestes.faits.clear()
        compose.onNodeWithTag("barre-sos-bouton").performClick()
        assertEquals(listOf("sos"), gestes.faits)
    }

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
