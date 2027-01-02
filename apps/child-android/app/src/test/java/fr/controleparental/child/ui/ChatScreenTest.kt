package fr.controleparental.child.ui

import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.webkit.MimeTypeMap
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.printToString
import androidx.compose.ui.unit.Density
import androidx.core.app.ActivityOptionsCompat
import androidx.core.content.FileProvider
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.location.JpegMetadata
import fr.controleparental.child.ui.model.ChatReaction
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.HideMessages
import fr.controleparental.child.ui.tabs.MessagesTab
import fr.controleparental.child.ui.theme.ChildTheme
import java.io.File
import java.io.FileOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Chaque action de la messagerie, par l'appui simple (celui de TalkBack), à 6 et à 12 ans. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w400dp-h1000dp")
class ChatScreenTest {
    @get:Rule
    val compose = createComposeRule()

    @Before fun preparerFileProvider() {
        shadowOf(MimeTypeMap.getSingleton()).addExtensionMimeTypeMapping("jpg", "image/jpeg")
        val field = FileProvider::class.java.getDeclaredField("sCache")
        field.isAccessible = true
        (field.get(null) as? MutableMap<*, *>)?.clear()
        val context = ApplicationProvider.getApplicationContext<Context>()
        val authority = "${context.packageName}.sosphotos"
        val info = requireNotNull(context.packageManager.resolveContentProvider(authority, PackageManager.GET_META_DATA)) {
            "FileProvider absent du manifeste pour $authority"
        }
        Robolectric.buildContentProvider(FileProvider::class.java).create(info)
    }

    private fun attendreRetirer(etape: String) {
        try {
            compose.waitUntil(5_000L) { compose.onAllNodesWithText("Retirer").fetchSemanticsNodes().isNotEmpty() }
        } catch (e: Throwable) {
            val arbre = runCatching { compose.onRoot(useUnmergedTree = true).printToString() }.getOrDefault("<indisponible>")
            throw AssertionError("$etape : « Retirer » jamais affiché. Arbre actuel :\n$arbre", e)
        }
    }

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

    @Test fun `le premier non lu précède les 50 messages déjà chargés par l’accueil`() {
        val messages = (60 downTo 0).map {
            ChatFixtures.message("m$it", "Mot numéro $it", read = it < 3, minute = 600 + it)
        }
        afficher(depart = ChatUi(messages.take(50), loaded = true, modern = true, more = true))
        chat = chat.copy(items = messages, firstAtOpening = "m3", more = false)
        compose.waitForIdle()
        compose.onNodeWithText("Mot numéro 3").assertIsDisplayed()
        compose.onNodeWithText("58 nouveaux messages").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [34], qualifiers = "en-rUS-w400dp-h1000dp")
    fun `sur un téléphone anglais la date reste dans la langue du libellé`() {
        afficher(depart = ChatUi(listOf(ChatFixtures.message("jour", "Bonjour")), loaded = true))
        compose.onNodeWithText("Aujourd’hui · samedi 2 janvier").assertIsDisplayed()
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

    @Test fun `en lecture moderne, une réponse sans quote affiche Message effacé même si le message est en liste`() {
        val cible = ChatFixtures.message("c1", "Texte disparu côté serveur")
        val reponse = ChatFixtures.message("r2", "Ma réponse", mine = true, replyTo = "c1", quote = null)
        afficher(depart = ChatUi(listOf(reponse, cible), loaded = true, modern = true))
        compose.onNodeWithText("En réponse à : Message effacé", substring = true).assertExists()
    }

    @Test fun `TalkBack - un seul arrêt en sélection, préfixe sur la citation, champ toujours nommé et Retour annule la réponse`() {
        var back: (() -> Unit)? = null
        compose.setContent {
            val dispatcher = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
            back = { dispatcher?.onBackPressed() }
            ChildTheme(young = false) { MessagesTab(chat, gestes) }
        }
        compose.waitForIdle()

        // Citation préfixée pour TalkBack et libellé de saut.
        val citation = compose.onNodeWithText("En réponse à : On part dans dix minutes !").fetchSemanticsNode()
        assertEquals("Aller au message cité", citation.config[SemanticsActions.OnClick].label)

        // Champ vide : « Ton message » est annoncé ; rempli : texte saisi sans contentDescription.
        val champVide = compose.onNodeWithTag("messages-champ").fetchSemanticsNode()
        assertEquals(listOf("Ton message"), champVide.config.getOrNull(SemanticsProperties.ContentDescription))
        compose.onNodeWithTag("messages-champ").performTextInput("Bonjour")
        compose.waitForIdle()
        val champRempli = compose.onNodeWithTag("messages-champ").fetchSemanticsNode()
        assertEquals("Bonjour", champRempli.config.getOrNull(SemanticsProperties.EditableText)?.text)
        assertNull(champRempli.config.getOrNull(SemanticsProperties.ContentDescription))

        // Retour annule d'abord la réponse en cours.
        appuyer("Merci 👍")
        dansLeDialogue("Répondre à ce message").performClick()
        compose.onNodeWithContentDescription("Annuler").assertExists()
        compose.runOnUiThread { back?.invoke() }
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Annuler").assertDoesNotExist()

        // Sélection : un seul arrêt TalkBack (aucune case à cocher séparée) et libellés explicites.
        appuyer("Merci 👍")
        dansLeDialogue("Choisir plusieurs messages").performScrollTo().performClick()
        assertEquals(0, compose.onAllNodes(isToggleable()).fetchSemanticsNodes().size)
        val choisie = compose.onNodeWithText("Merci 👍").fetchSemanticsNode()
        assertEquals("Ne plus choisir ce message", choisie.config[SemanticsActions.OnClick].label)
        val autre = compose.onNodeWithText("Voici le programme de samedi").fetchSemanticsNode()
        assertEquals("Choisir ce message", autre.config[SemanticsActions.OnClick].label)
    }

    @Test fun `rotation conserve la réponse en cours, la sélection et le filtre même après retour sur ChatUi vide`() {
        val restoration = StateRestorationTester(compose)
        restoration.setContent { ChildTheme(young = false) { MessagesTab(chat, gestes) } }
        compose.waitForIdle()

        // 1) Réponse en cours : après rotation réelle, chat repart de ChatUi() avant relecture.
        appuyer("Merci 👍")
        dansLeDialogue("Répondre à ce message").performClick()
        compose.onNodeWithContentDescription("Annuler").assertExists()

        chat = ChatUi()
        restoration.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        // Tant que la conversation n'est pas relue (modern = false), Envoyer reste inactif pour ne pas perdre la citation.
        compose.onNodeWithTag("messages-champ").performTextInput("Après rotation")
        compose.onNodeWithTag("messages-envoyer").assertIsNotEnabled()

        chat = ChatFixtures.conversation
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Annuler").assertExists()
        compose.onNodeWithTag("messages-envoyer").assertIsEnabled().performClick()
        assertEquals(listOf<Pair<String, String?>>("Après rotation" to "e1"), envois)
        // Envoi réussi : la citation quitte la zone de saisie.
        chat = chat.copy(sentCount = chat.sentCount + 1)
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Annuler").assertDoesNotExist()

        // 2) Sélection conservée après rotation réelle (ChatUi() puis relecture).
        appuyer("Merci 👍")
        dansLeDialogue("Choisir plusieurs messages").performScrollTo().performClick()
        compose.onNodeWithText("1 message choisi").assertIsDisplayed()

        chat = ChatUi()
        restoration.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        chat = ChatFixtures.conversation
        compose.waitForIdle()
        compose.onNodeWithText("1 message choisi").assertIsDisplayed()
        decrit("Fermer")

        // 3) Filtre de recherche conservé après rotation.
        decrit("Chercher")
        compose.onNode(hasSetTextAction()).performTextInput("programme")
        compose.onNodeWithText("Voici le programme de samedi").assertIsDisplayed()

        restoration.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        compose.onNodeWithText("Voici le programme de samedi").assertIsDisplayed()
        assertEquals(0, compose.onAllNodesWithText("Merci 👍").fetchSemanticsNodes().size)
    }

    @Test fun `une photo choisie par l'enfant est acceptée, réduite et sans métadonnées`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        for ((largeur, hauteur) in listOf(16 to 16, 2000 to 1000)) {
            val file = MessageAttachments.newCaptureFile(context)
            FileOutputStream(file).use { out ->
                Bitmap.createBitmap(largeur, hauteur, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, out)
            }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.sosphotos", file)
            val (piece, erreur) = MessageAttachments.prepareFromUri(context, uri, emptyList())
            assertNull("Photo $largeur × $hauteur refusée : $erreur", erreur)
            assertEquals(MessageAttachments.Kind.IMAGE, requireNotNull(piece).kind)
            val jpeg = requireNotNull(piece.bytes)
            assertFalse(JpegMetadata.hasMetadata(jpeg))
            val image = requireNotNull(BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size))
            assertEquals(minOf(largeur, 1600) to minOf(hauteur, 800), image.width to image.height)
            MessageAttachments.cleanupCaptureFile(file)
        }
    }

    @Test fun `un fichier illisible nommé jpg est refusé sans bloquer`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val file = MessageAttachments.newCaptureFile(context).apply { writeText("pas une image") }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.sosphotos", file)
        val (piece, erreur) = MessageAttachments.prepareFromUri(context, uri, emptyList())
        assertNull(piece)
        assertEquals(MessageAttachments.ValidationError.TYPE_FORBIDDEN, erreur)
        MessageAttachments.cleanupCaptureFile(file)
    }

    @Test fun `rotation pendant la prise de photo garde le chemin, joint la photo et nettoie le fichier brut`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val dir = File(context.cacheDir, "msg-capture").apply { mkdirs() }
        val vieux = File(dir, "capture-vieux.jpg").apply {
            writeBytes(byteArrayOf(9, 9))
            setLastModified(System.currentTimeMillis() - 10_000L)
        }
        var launchedRc: Int? = null
        var createdFile: File? = null
        val registry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(
                requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?,
            ) {
                launchedRc = requestCode
                val uri = input as Uri
                val f = File(dir, requireNotNull(uri.lastPathSegment))
                createdFile = f
                FileOutputStream(f).use { out ->
                    Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, out)
                }
            }
        }
        val owner = object : ActivityResultRegistryOwner {
            override val activityResultRegistry: ActivityResultRegistry = registry
        }
        val restoration = StateRestorationTester(compose)
        restoration.setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) {
                ChildTheme(young = false) { MessagesTab(chat, gestes) }
            }
        }
        compose.waitForIdle()
        // Le vieux fichier orphelin est nettoyé au démarrage, sans supprimer le dossier.
        compose.waitUntil(3_000L) { !vieux.exists() }
        assertTrue(dir.isDirectory)

        decrit("Joindre")
        dansLeDialogue("Appareil photo").performScrollTo().performClick()
        assertNotNull("L'appareil photo n'a pas été lancé", launchedRc)
        assertTrue(createdFile!!.exists())

        // Rotation pendant que l'appareil photo est ouvert, puis retour ok = true.
        restoration.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        compose.runOnUiThread { registry.dispatchResult(launchedRc!!, true) }
        attendreRetirer("après rotation pendant la prise de photo")
        assertFalse("Le fichier temporaire brut doit être nettoyé", createdFile!!.exists())

        // Une nouvelle rotation avec une pièce en attente prévient l'enfant de la rechoisir.
        restoration.emulateSavedInstanceStateRestore()
        compose.waitForIdle()
        compose.onNodeWithText("choisis de nouveau ta pièce jointe", substring = true).assertIsDisplayed()
    }

    @Test fun `retour appareil photo livré avant recomposition - photo jointe, vieux fichier nettoyé et avis conservé`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val dir = File(context.cacheDir, "msg-capture").apply { mkdirs() }
        var launchedRc: Int? = null
        var createdFile: File? = null
        val registry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(
                requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?,
            ) {
                launchedRc = requestCode
                val uri = input as Uri
                val f = File(dir, requireNotNull(uri.lastPathSegment))
                createdFile = f
                FileOutputStream(f).use { out ->
                    Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, out)
                }
            }
        }
        val owner = object : ActivityResultRegistryOwner {
            override val activityResultRegistry: ActivityResultRegistry = registry
        }
        var mounted by mutableStateOf(true)
        compose.setContent {
            val holder = rememberSaveableStateHolder()
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) {
                if (mounted) holder.SaveableStateProvider("chat") {
                    ChildTheme(young = false) { MessagesTab(chat, gestes) }
                }
            }
        }
        compose.waitForIdle()

        // 1re photo jointe avant la rotation (hadPending = true).
        decrit("Joindre")
        dansLeDialogue("Appareil photo").performScrollTo().performClick()
        assertNotNull("1re photo non lancée", launchedRc)
        compose.runOnUiThread { registry.dispatchResult(launchedRc!!, true) }
        attendreRetirer("1re photo avant rotation")

        // 2e photo lancée, activité démontée, résultat livré AVANT la recomposition (cas réel Android).
        launchedRc = null
        decrit("Joindre")
        dansLeDialogue("Appareil photo").performScrollTo().performClick()
        val rc2 = requireNotNull(launchedRc) { "2e photo non lancée" }
        val file2 = requireNotNull(createdFile)
        // Vieillir file2 au-delà d'openedAtMs : seul captureAtStart la protège du nettoyage au retour.
        file2.setLastModified(System.currentTimeMillis() - 10_000L)
        val vieux = File(dir, "capture-orphelin.jpg").apply {
            writeBytes(byteArrayOf(7, 8, 9))
            setLastModified(System.currentTimeMillis() - 10_000L)
        }

        mounted = false
        compose.waitForIdle()
        // Aucun rappel inscrit : le résultat reste en attente dans ActivityResultRegistry.
        compose.runOnUiThread { registry.dispatchResult(rc2, true) }

        // Recomposition : DisposableEffect livre le résultat avant LaunchedEffect(Unit).
        mounted = true
        compose.waitForIdle()
        attendreRetirer("2e photo livrée avant recomposition")
        compose.waitUntil(3_000L) { !vieux.exists() && !file2.exists() }
        assertTrue(dir.isDirectory)
        // L'avis « choisis de nouveau ta pièce jointe » (pour la 1re photo) n'a pas été effacé par addUris.
        compose.onNodeWithText("choisis de nouveau ta pièce jointe", substring = true).assertIsDisplayed()
    }
}
