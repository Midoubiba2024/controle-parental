package fr.controleparental.child.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import fr.controleparental.child.ui.components.TAG_EMERGENCY_TEXT
import fr.controleparental.child.ui.components.TAG_SOS_TEXT
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.mydata.CallConsentUi
import fr.controleparental.child.ui.mydata.ComplianceUi
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * LOT 21 — L'écran d'accord (ouvert tout seul après l'appairage), « Mon journal » et « Mes
 * demandes » ne bloquent JAMAIS l'accès au SOS ni à l'appel d'urgence (112) : l'onglet « Accueil »
 * y reste à l'écran, et un seul appui montre les deux boutons, entiers et lisibles, texte à
 * 200 %, téléphone étroit et paysage (mêmes critères que SosToujoursVisibleTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class PagesDroitsSosVisibleTest {

    @get:Rule
    val compose = createComposeRule()

    private var etat by mutableStateOf(ScreenFixtures.state())
    private var onglet by mutableStateOf(ChildTab.HOME)

    /** Comme dans l'appli : toucher un onglet referme la page ouverte. */
    private fun afficher(state: ChildUiState, tab: ChildTab) {
        etat = state
        onglet = tab
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    ChildApp(etat, ChildActions.NONE, onglet, onTab = { onglet = it; etat = etat.copy(compliance = ComplianceUi()) }, onSosCardVisible = {})
                }
            }
        }
        compose.waitForIdle()
    }

    private fun texteLayout(n: SemanticsNode): TextLayoutResult? {
        val action = n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action ?: return null
        val out = mutableListOf<TextLayoutResult>()
        action(out)
        return out.firstOrNull()
    }

    private fun entierementVisible(tag: String, quoi: String) {
        val ecran = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val noeuds = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes()
        val ok = noeuds.any { n ->
            val b = n.boundsInRoot
            val layout = texteLayout(n)
            n.size.height > 0 && b.height >= n.size.height - 1f && b.width >= n.size.width - 1f &&
                b.top >= ecran.top - 1f && b.bottom <= ecran.bottom + 1f && b.left >= ecran.left - 1f && b.right <= ecran.right + 1f &&
                layout != null && !layout.multiParagraph.didExceedMaxLines
        }
        assertTrue("$quoi : aucun exemplaire entièrement visible ($noeuds, écran $ecran)", ok)
    }

    private fun verifierSosEt112() {
        assertTrue(compose.onAllNodesWithTag("barre-secours").fetchSemanticsNodes().isEmpty())
        compose.onNodeWithTag("onglet-accueil").assertIsDisplayed().performClick()
        compose.waitForIdle()
        entierementVisible(TAG_SOS_TEXT, "Bouton SOS")
        entierementVisible(TAG_EMERGENCY_TEXT, "Appel d'urgence 112")
        entierementVisible("explication-sos", "Alerter mes parents")
        entierementVisible("explication-urgence", "Appel d'urgence")
        val page = compose.onNodeWithTag("page-accueil").fetchSemanticsNode().boundsInRoot
        val barre = compose.onNodeWithTag("barre-secours").fetchSemanticsNode().boundsInRoot
        assertTrue(page.bottom <= barre.top + 1f)
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun accordJeuneEnfantSurLAccueil() {
        val petite = ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD)
        afficher(ComplianceFixtures.with(petite, ComplianceFixtures.assent(young = true)), ChildTab.HOME)
        verifierSosEt112()
    }

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun accordPreadoEnPaysage() {
        afficher(ComplianceFixtures.with(ScreenFixtures.state(), ComplianceFixtures.assent(young = false)), ChildTab.SHARED)
        verifierSosEt112()
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun monJournal() {
        afficher(ComplianceFixtures.with(ScreenFixtures.state(), ComplianceFixtures.journalPage), ChildTab.SHARED)
        verifierSosEt112()
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun mesDemandes() {
        afficher(ComplianceFixtures.with(ScreenFixtures.state(), ComplianceFixtures.requestsPage), ChildTab.SHARED)
        verifierSosEt112()
    }

    // LOT 38 — l'écran d'accord sur les appels, qui peut aussi s'ouvrir tout seul.
    private val appels = ComplianceFixtures.with(ScreenFixtures.state(), ComplianceFixtures.calls(CallConsentUi(asked = true)))

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun accordSurLesAppels() { afficher(appels, ChildTab.SHARED); verifierSosEt112() }

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun accordSurLesAppelsEnPaysage() { afficher(appels, ChildTab.SHARED); verifierSosEt112() }
}
