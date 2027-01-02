package fr.controleparental.child.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.tabs.SENT_NOTICE_MS
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Demande du parent (26/12/2026) : l'enfant ouvre, lit et répond dans un onglet à part, bien visible. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-w360dp-h740dp")
class MessagesTabTest {
    @get:Rule
    val compose = createComposeRule()

    private val envoyes = mutableListOf<String>()
    private var onglet by mutableStateOf(ChildTab.HOME)
    private var etat by mutableStateOf(ScreenFixtures.state())

    private fun afficher(depart: ChildTab, state: ChildUiState = ScreenFixtures.state()) {
        onglet = depart; etat = state
        val gestes = object : ChildActions {
            override fun openMessages() { onglet = ChildTab.MESSAGES }
            override fun sendMessage(text: String) { envoyes += text }
        }
        compose.setContent { ChildTheme { ChildApp(etat, gestes, onglet, onTab = { onglet = it }, onSosCardVisible = {}) } }
        compose.waitForIdle()
    }

    private val chat get() = ScreenFixtures.conversation

    @Test fun `l'onglet Messages est dans la barre, avec le nombre de nouveaux messages`() {
        afficher(ChildTab.HOME)
        compose.onNodeWithContentDescription("1 nouveau message", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithTag("onglet-messages").assertIsDisplayed().performClick()
        compose.waitForIdle()
        assertEquals(ChildTab.MESSAGES, onglet)
        compose.onNodeWithTag("messages-dernier").assertIsDisplayed()
        compose.onNodeWithText("Pense à finir tes devoirs avant de jouer.").assertIsDisplayed()
    }

    @Test fun `depuis l'accueil, le message s'ouvre d'un appui, pour les deux accueils`() {
        afficher(ChildTab.HOME)
        for (profil in listOf(AgeProfile.PRETEEN, AgeProfile.YOUNG_CHILD)) {
            etat = ScreenFixtures.state(profile = profil); onglet = ChildTab.HOME
            compose.waitForIdle()
            compose.onNodeWithTag("messages-ouvrir").performScrollTo().performClick()
            compose.waitForIdle()
            assertEquals("$profil", ChildTab.MESSAGES, onglet)
        }
    }

    @Test fun `toute la conversation se lit, avec son auteur et sa date`() {
        afficher(ChildTab.MESSAGES)
        compose.onNodeWithText("Tu es bien rentrée ?").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Tes parents · hier à", substring = true).assertExists()
        compose.onNodeWithText("(31/12)", substring = true).assertExists()
        compose.onNodeWithText("Toi · le 01/01 à", substring = true).assertExists()
        compose.onNodeWithText("Tes parents · le 01/01 à", substring = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("lu par tes parents", substring = true).assertExists()
    }

    @Test fun `l'enfant écrit, ou répond en un appui`() {
        afficher(ChildTab.MESSAGES)
        compose.onNodeWithTag("messages-envoyer").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("messages-champ").performScrollTo().performTextInput("  Je rentre à 17 h ")
        compose.onNodeWithTag("messages-envoyer").performScrollTo().assertIsEnabled().performClick()
        compose.onNodeWithText("J'arrive").performScrollTo().performClick()
        assertEquals(listOf("Je rentre à 17 h", "J'arrive"), envoyes)
    }

    @Test fun `un échec garde le texte, un envoi réussi vide le champ`() {
        afficher(ChildTab.MESSAGES)
        compose.onNodeWithTag("messages-champ").performScrollTo().performTextInput("Coucou")
        etat = etat.copy(chat = chat.copy(sendFailed = true))
        compose.waitForIdle()
        compose.onNodeWithTag("messages-champ").assertTextContains("Coucou")
        compose.onNodeWithTag("messages-etat").assertTextContains("n'est pas parti", substring = true)
        etat = etat.copy(chat = chat.copy(sentText = "Coucou", sentCount = 1))
        compose.waitForIdle()
        assertEquals(0, compose.onAllNodesWithText("Coucou").fetchSemanticsNodes().size)
        compose.onNodeWithTag("messages-etat").assertTextContains("Message envoyé à tes parents.")
        // L'annonce s'efface d'elle-même ; un échec, lui, reste affiché.
        compose.mainClock.advanceTimeBy(SENT_NOTICE_MS + 100)
        compose.waitForIdle()
        assertEquals(0, compose.onAllNodesWithTag("messages-etat").fetchSemanticsNodes().size)
        etat = etat.copy(chat = etat.chat.copy(sendFailed = true))
        compose.mainClock.advanceTimeBy(SENT_NOTICE_MS * 2)
        compose.waitForIdle()
        compose.onNodeWithTag("messages-etat").assertTextContains("n'est pas parti", substring = true)
    }

    @Test fun `aucun message ne s'annonce qu'après une lecture réussie`() {
        afficher(ChildTab.MESSAGES, ScreenFixtures.state().copy(chat = ChatUi()))
        assertEquals(0, compose.onAllNodesWithText("Aucun message ici").fetchSemanticsNodes().size)
        etat = etat.copy(chat = ChatUi(loaded = true))
        compose.waitForIdle()
        compose.onNodeWithText("Aucun message ici").assertIsDisplayed()
    }

    @Test @Config(qualifiers = "fr-w320dp-h640dp")
    fun `petit téléphone - les cinq onglets restent entiers, sans se toucher`() {
        afficher(ChildTab.HOME)
        val libelles = listOf("Accueil", "Échanges", "Coran", "Mes données", "Règles").map { nom ->
            compose.onNodeWithText(nom, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        }
        libelles.zipWithNext().forEach { (gauche, droite) -> assertEquals("$gauche | $droite", true, gauche.right <= droite.left) }
        assertEquals(true, libelles.first().left >= 0f && libelles.last().right <= compose.onNodeWithTag("onglet-regles").fetchSemanticsNode().boundsInRoot.right + 3f)
    }
}
