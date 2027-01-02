package fr.controleparental.child.ui

import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.ui.model.ChatReaction
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.HideMessages
import fr.controleparental.child.ui.tabs.MessagesTab
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Chaque action de la messagerie, par l'appui simple (celui de TalkBack), à 6 et à 12 ans. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w400dp-h1000dp")
class ChatScreenTest {
    @get:Rule
    val compose = createComposeRule()

    private var chat by mutableStateOf(ChatFixtures.conversation)
    private val envois = mutableListOf<Pair<String, String?>>()
    private val reactions = mutableListOf<Pair<String, String?>>()
    private val effacements = mutableListOf<HideMessages>()
    private val ouvertes = mutableListOf<String>()
    private var anciens = 0

    private val gestes = object : ChildActions {
        override fun post(text: String, files: List<MessageAttachments.PendingFile>, replyTo: String?) {
            envois += text to replyTo
        }
        override fun react(id: String, emoji: String?) { reactions += id to emoji }
        override fun hideMessages(target: HideMessages) { effacements += target }
        override fun olderMessages() { anciens++ }
        override fun openAttachment(attachment: MessageAttachments.AttachmentUi) { ouvertes += attachment.id }
    }

    private fun afficher(young: Boolean = false, depart: ChatUi = ChatFixtures.conversation, texte: Float = 1f) {
        chat = depart
        compose.setContent {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, texte)) {
                ChildTheme(young = young) { MessagesTab(chat, gestes) }
            }
        }
        compose.waitForIdle()
    }

    private fun appuyer(text: String) {
        compose.onNodeWithText(text).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
    }

    private fun decrit(description: String) {
        compose.onNodeWithContentDescription(description).performClick()
        compose.waitForIdle()
    }

    private fun dansLeDialogue(text: String) = compose.onNode(hasText(text) and hasAnyAncestor(isDialog()))

    @Test fun `sans appui long, l'appui simple ouvre les actions du message`() {
        afficher()
        val bulle = compose.onNodeWithText("Merci 👍").fetchSemanticsNode()
        assertEquals("Actions du message", bulle.config[SemanticsActions.OnClick].label)
        appuyer("Merci 👍")
        for (action in listOf("Répondre à ce message", "Copier le texte", "Écouter", "Choisir plusieurs messages", "Effacer de mon téléphone")) {
            dansLeDialogue(action).performScrollTo().assertIsDisplayed()
        }
    }

    @Test fun `« Fermer » ferme le menu sans rien changer`() {
        afficher()
        appuyer("Merci 👍")
        dansLeDialogue("Fermer").performScrollTo().assertIsDisplayed().performClick()
        compose.waitForIdle()
        dansLeDialogue("Fermer").assertDoesNotExist()
        assertEquals(0, reactions.size + envois.size + effacements.size)
    }

    @Test fun `TalkBack reçoit l'auteur, le jour, l'heure et « lu », sans perdre le texte`() {
        afficher()
        compose.onNode(hasText("Merci 👍") and hasText("Toi · hier à 18:12 (01/01)", substring = true)
            and hasText("lu par tes parents", substring = true) and hasText("Tes parents · ❤️")).assertExists()
    }

    @Test fun `répondre à un message précis`() {
        afficher()
        appuyer("Merci 👍")
        dansLeDialogue("Répondre à ce message").performClick()
        compose.onNodeWithTag("messages-champ").performTextInput("De rien")
        compose.onNodeWithTag("messages-envoyer").performClick()
        assertEquals(listOf<Pair<String, String?>>("De rien" to "e1"), envois)
    }

    @Test fun `réagir, puis retirer sa réaction`() {
        afficher()
        appuyer("Merci 👍")
        decrit("Réagir avec 👍")
        assertEquals("e1" to "👍", reactions.single())
        chat = chat.copy(items = chat.items.map {
            if (it.id == "e1") it.copy(reactions = listOf(ChatReaction("👍", mine = true))) else it
        })
        appuyer("Merci 👍")
        decrit("Retirer ma réaction 👍")
        assertEquals("e1" to null, reactions.last())
    }

    @Test fun `copier le texte et ouvrir les pièces jointes`() {
        afficher()
        appuyer("Merci 👍")
        dansLeDialogue("Copier le texte").performScrollTo().performClick()
        val presse = ApplicationProvider.getApplicationContext<Context>().getSystemService(ClipboardManager::class.java)
        assertEquals("Merci 👍", presse.primaryClip?.getItemAt(0)?.text?.toString())
        decrit("Écouter le message vocal, 0:12")
        compose.onNodeWithContentDescription("Programme samedi.pdf", substring = true).performScrollTo().performClick()
        assertEquals(listOf("a2", "a1"), ouvertes)
    }

    @Test fun `effacer un message demande une confirmation, qu'on peut refuser`() {
        afficher()
        appuyer("Merci 👍")
        dansLeDialogue("Effacer de mon téléphone").performScrollTo().performClick()
        dansLeDialogue("Ce message disparaît de ton téléphone.").assertExists()
        dansLeDialogue("Mais tes parents gardent leur copie.").assertExists()
        dansLeDialogue("Annuler").performScrollTo().performClick()
        assertTrue(effacements.isEmpty())
        appuyer("Merci 👍")
        dansLeDialogue("Effacer de mon téléphone").performScrollTo().performClick()
        dansLeDialogue("Effacer").performScrollTo().performClick()
        assertEquals(HideMessages.Selected(setOf("e1")), effacements.single())
    }

    @Test fun `à 6 ans, les boutons disent ce qu'ils font`() {
        afficher(young = true)
        appuyer("Merci 👍")
        dansLeDialogue("Effacer").performScrollTo().performClick()
        dansLeDialogue("Non, je le garde").performScrollTo().assertIsDisplayed()
        dansLeDialogue("Oui, effacer").performScrollTo().performClick()
        assertEquals(HideMessages.Selected(setOf("e1")), effacements.single())
    }

    @Test fun `choisir plusieurs messages, tout choisir, effacer`() {
        afficher()
        appuyer("Merci 👍")
        dansLeDialogue("Choisir plusieurs messages").performScrollTo().performClick()
        compose.onNodeWithText("1 message choisi").assertIsDisplayed()
        compose.onNodeWithText("Tout choisir").performClick()
        compose.onNodeWithText("5 messages choisis").assertIsDisplayed()
        compose.onNodeWithText("Effacer les 5 messages").performClick()
        dansLeDialogue("Effacer les 5 messages").performScrollTo().performClick()
        assertEquals(HideMessages.Selected(setOf("r1", "p2", "v1", "e1", "p1")), effacements.single())
    }

    @Test fun `tout effacer s'arrête au dernier message vu à l'ouverture du menu`() {
        afficher()
        val borne = chat.items.first().createdAt
        decrit("Plus")
        dansLeDialogue("Effacer tout l’historique").performScrollTo().performClick()
        // Un message arrive pendant que l'enfant lit la confirmation.
        chat = chat.copy(items = listOf(ChatFixtures.message("n1", "Encore un mot", read = false, minute = 20 * 60)) + chat.items)
        compose.waitForIdle()
        dansLeDialogue("Tout effacer").performScrollTo().performClick()
        assertEquals(HideMessages.Until(borne), effacements.single())
    }

    @Test fun `chercher reste sur le téléphone, puis montre le message dans la conversation`() {
        afficher()
        decrit("Chercher")
        compose.onNode(hasSetTextAction()).performTextInput("programme")
        compose.onNodeWithText("Voici le programme de samedi").assertIsDisplayed()
        assertEquals(0, compose.onAllNodesWithText("Merci 👍").fetchSemanticsNodes().size)
        assertEquals(0, anciens)
        compose.onNodeWithText("Voir dans la conversation").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("messages-champ").assertExists()
        compose.onNodeWithText("Voici le programme de samedi").assertIsDisplayed()
    }

    private val histoire = (39 downTo 0).map {
        ChatFixtures.message(
            "h%02d".format(it), if (it == 5) "Le message ancien" else "Message numéro $it",
            mine = it == 39, minute = 600 + it,
        )
    }

    @Test fun `« Voir dans la conversation » reste sur le message, même si le dernier est de l'enfant`() {
        afficher(depart = ChatUi(histoire, loaded = true, modern = true))
        decrit("Chercher")
        compose.onNode(hasSetTextAction()).performTextInput("ancien")
        compose.onNodeWithText("Voir dans la conversation").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Le message ancien").assertIsDisplayed()
    }

    @Test fun `des non lus arrivés après l'ouverture sont montrés depuis le premier`() {
        afficher(depart = ChatUi(histoire, loaded = true, modern = true))
        val nouveaux = (24 downTo 0).map {
            ChatFixtures.message("z%02d".format(it), "Nouveau $it", read = false, minute = 900 + it)
        }
        chat = chat.copy(items = nouveaux + chat.items, openedUnread = nouveaux.map { it.id }.toSet())
        compose.waitForIdle()
        compose.onNodeWithText("Nouveau 0").assertIsDisplayed()
        compose.onNodeWithText("25 nouveaux messages").assertIsDisplayed()
    }

    @Test fun `un vocal envoyé sans texte montre sa carte, sans « Pièce jointe » ni deuxième bouton d'écoute`() {
        afficher(young = true, depart = ChatFixtures.conversation.copy(items = ChatFixtures.conversation.items.filter { it.id == "v1" }))
        compose.onNodeWithContentDescription("Écouter le message vocal, 0:12").assertIsDisplayed()
        assertEquals(0, compose.onAllNodesWithText("Pièce jointe").fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodesWithText("Écouter").fetchSemanticsNodes().size)
    }

    @Test fun `une conversation vidée ne dit pas que les parents n'ont jamais écrit`() {
        afficher(young = true, depart = ChatFixtures.vide)
        compose.onNodeWithText("Aucun message ici").assertIsDisplayed()
        compose.onNodeWithText("Dis bonjour à Papa et Maman !").assertIsDisplayed()
        compose.onNodeWithText("👋 Bonjour !").performClick()
        assertEquals("👋 Bonjour !", envois.single().first)
    }

    @Test fun `un message cité qui n'est plus là s'écrit « Message effacé »`() {
        afficher(depart = ChatUi(listOf(ChatFixtures.message("m", "D'accord alors", replyTo = "parti")), loaded = true, modern = true))
        compose.onNodeWithText("Message effacé", substring = true).assertExists()
    }

    @Test fun `avec un ancien serveur, on lit et on écrit, sans répondre ni effacer`() {
        afficher(depart = ChatFixtures.conversation.copy(modern = false))
        appuyer("Merci 👍")
        dansLeDialogue("Copier le texte").assertExists()
        for (absente in listOf("Répondre à ce message", "Choisir plusieurs messages", "Effacer de mon téléphone")) {
            assertEquals(absente, 0, compose.onAllNodesWithText(absente).fetchSemanticsNodes().size)
        }
    }

    @Test fun `les réponses en un appui selon l'âge`() {
        afficher(young = true)
        compose.onNodeWithText("🏃 J'arrive").performScrollTo().performClick()
        assertEquals("🏃 J'arrive" to null, envois.single())
        compose.onNodeWithText("👍 D'accord").assertExists()
        compose.onNodeWithText("📞 Appelle-moi").assertExists()
    }

    @Test fun `un smiley choisi va dans le message`() {
        afficher()
        decrit("Joindre")
        dansLeDialogue("Émojis").performScrollTo().performClick()
        compose.onNodeWithText("😀").performClick()
        compose.onNodeWithTag("messages-envoyer").performClick()
        assertEquals("😀", envois.single().first)
    }

    @Test fun `texte à 200 % - le champ a toute sa ligne, les boutons passent dessous`() {
        afficher(texte = 2f)
        val champ = compose.onNodeWithTag("messages-champ").fetchSemanticsNode().boundsInRoot
        val envoyer = compose.onNodeWithTag("messages-envoyer").fetchSemanticsNode().boundsInRoot
        assertTrue("$champ | $envoyer", champ.bottom <= envoyer.top)
    }
}
