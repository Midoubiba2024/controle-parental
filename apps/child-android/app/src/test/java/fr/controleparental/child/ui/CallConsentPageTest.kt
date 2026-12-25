package fr.controleparental.child.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.InputModeManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.mydata.CallConsentUi
import fr.controleparental.child.ui.mydata.CallConsentUi.State
import fr.controleparental.child.ui.mydata.MyDataPage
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
 * LOT 38 — Écran d'accord et interrupteur : l'enfant choisit librement. Dire oui passe toujours
 * par l'écran qui explique ; dire non, ou couper, prend un seul geste.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class CallConsentPageTest {

    @get:Rule
    val compose = createComposeRule()

    private val gestes = mutableListOf<String>()
    private val actions = object : ChildActions {
        override fun answerCalls(accept: Boolean) { gestes += if (accept) "oui" else "non" }
        override fun allowCallLog() { gestes += "autorisation" }
        override fun openPage(page: MyDataPage) { gestes += "page $page" }
        override fun closePageToHome() { gestes += "accueil" }
    }

    /** Écran touché au doigt : contrairement au clavier, un appui ne ramène pas l'élément à l'écran. */
    @OptIn(ExperimentalComposeUiApi::class)
    private object AuDoigt : InputModeManager {
        override val inputMode = InputMode.Touch
        override fun requestInputMode(inputMode: InputMode) = inputMode == InputMode.Touch
    }

    // Un seul setContent par essai : les affichages suivants changent l'état affiché.
    private var affiche by mutableStateOf<Pair<ChildUiState, ChildTab>?>(null)

    private fun afficher(etat: ChildUiState, onglet: ChildTab) {
        val premier = affiche == null
        affiche = etat to onglet
        gestes.clear()
        if (premier) {
            compose.setContent {
                CompositionLocalProvider(LocalInputModeManager provides AuDoigt) {
                    ChildTheme { affiche?.let { (e, o) -> ChildApp(e, actions, o, onTab = {}, sosCardFraction = 0f, onSosCardVisible = {}) } }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun page(appels: CallConsentUi) = afficher(ScreenFixtures.state().copy(compliance = ComplianceFixtures.calls(appels)), ChildTab.SHARED)
    private fun reglages(appels: CallConsentUi) = afficher(ScreenFixtures.state(calls = appels), ChildTab.SETTINGS)

    private fun present(repere: String) = compose.onAllNodesWithTag(repere).fetchSemanticsNodes().isNotEmpty()
    private fun toucher(repere: String) = compose.onNodeWithTag(repere).performSemanticsAction(SemanticsActions.OnClick)

    @Test fun ouiEtNonOntLaMemeImportance() {
        for (demande in listOf(true, false)) {
            page(CallConsentUi(asked = demande))
            val (oui, non) = listOf("appels-oui", "appels-non").map { compose.onNodeWithTag(it).assertIsEnabled().fetchSemanticsNode() }
            assertEquals("même taille", oui.size, non.size)
            assertEquals("l'un sous l'autre", oui.positionInRoot.x, non.positionInRoot.x)
            toucher("appels-oui")
            toucher("appels-non")
            assertEquals(listOf("oui", "non"), gestes)
        }
    }

    @Test fun toutEstDitAvantLesDeuxReponses() {
        page(CallConsentUi(asked = true))
        val textes = compose.onRoot(useUnmergedTree = true).fetchSemanticsNode().let { racine ->
            generateSequence(listOf(racine)) { niveau -> niveau.flatMap { it.children }.ifEmpty { null } }.flatten()
                .flatMap { it.config.getOrNull(SemanticsProperties.Text).orEmpty() }.map { it.text }.toList()
        }
        for (mots in listOf("rien n'est écouté", "le nom ou le numéro", "112, 15, 17, 18, 114, 115, 119, 3018, 3114", "jamais l'activer à ta place")) {
            assertTrue("« $mots » doit se lire sur l'écran", textes.any { mots in it })
        }
    }

    @Test fun apresUnRefusPlusAucuneQuestion() {
        page(CallConsentUi(answered = false))
        for (repere in listOf("appels-oui", "appels-non", "appels-arreter", "appels-autorisation")) assertTrue(repere, !present(repere))
        assertTrue("confirmation", present("appels-etat"))
        toucher("appels-retour-accueil")
        assertEquals(listOf("accueil"), gestes)
    }

    @Test fun apresUnAccordIlResteLAutorisationEtLArret() {
        for (bloque in listOf(false, true)) {
            page(CallConsentUi(on = true, state = State.NO_PERMISSION, answered = true, permissionBlocked = bloque))
            assertTrue("une seule action mise en avant", !present("appels-retour-accueil"))
            toucher("appels-autorisation")
            toucher("appels-arreter")
            assertEquals(listOf("autorisation", "non"), gestes)
        }
    }

    @Test fun sansLesNouveauxTextesSeulLeRefusEstPossible() {
        page(CallConsentUi(state = State.TERMS, asked = true))
        compose.onNodeWithTag("appels-oui").assertIsNotEnabled()
        compose.onNodeWithTag("appels-non").assertIsEnabled()
    }

    @Test fun lInterrupteurCoupeToutDeSuiteEtFaitLireAvantDActiver() {
        reglages(CallConsentUi())
        toucher("appels-interrupteur")
        assertEquals("activer : d'abord lire", listOf("page CALLS"), gestes)
        reglages(CallConsentUi(on = true, state = State.SHARED, dateMs = ScreenFixtures.NOW))
        toucher("appels-interrupteur")
        assertEquals("couper : tout de suite", listOf("non"), gestes)
    }

    /** Page arrêtée au pire endroit : le titre dépasse de la barre d'onglets, pas l'interrupteur. */
    @Test fun couperSeVoitMemeQuandSeulLeTitreDepassait() {
        val partage = CallConsentUi(on = true, state = State.SHARED, dateMs = ScreenFixtures.NOW)
        afficher(ScreenFixtures.state(allPermissionsOk = false, calls = partage), ChildTab.SETTINGS)
        val carte = { compose.onNodeWithTag("appels-interrupteur").fetchSemanticsNode() }
        val page = compose.onNode(hasScrollAction())
        val titre = 20 * compose.density.density
        val trajet = carte().positionInRoot.y + titre - page.fetchSemanticsNode().boundsInRoot.bottom
        page.performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, trajet) }
        compose.waitForIdle()
        assertEquals("mise en place : seul le titre dépasse", titre, carte().boundsInRoot.height, 1f)

        compose.onNodeWithTag("appels-interrupteur").performTouchInput { click(Offset(centerX, titre / 2)) }
        compose.waitForIdle()
        assertEquals(listOf("non"), gestes)
        assertEquals("l'interrupteur et son état se voient sans défiler", carte().size.height.toFloat(), carte().boundsInRoot.height, 1f)
    }
}
