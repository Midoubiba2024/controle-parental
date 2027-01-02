package fr.controleparental.child.ui

import android.app.Activity
import android.app.Application
import android.content.ActivityNotFoundException
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.core.app.ActivityOptionsCompat
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.ui.model.ChatUi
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
import org.robolectric.shadows.ShadowContentResolver

/** Le registre intercepte les vrais contrats Compose sans installer de dictaphone ni accorder le micro. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-w320dp-h640dp")
class VocalTest {
    @get:Rule val compose = createComposeRule()

    private val intents = mutableListOf<Intent>()
    private var absent = false
    private var code = 0
    private val registre = object : ActivityResultRegistry() {
        override fun <I, O> onLaunch(
            requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?,
        ) {
            val intent = contract.createIntent(ApplicationProvider.getApplicationContext<Application>(), input)
            intents.add(intent)
            if (absent && intent.action == MediaStore.Audio.Media.RECORD_SOUND_ACTION) throw ActivityNotFoundException()
            code = requestCode
        }
    }

    private fun ouvrir() {
        val owner = object : ActivityResultRegistryOwner { override val activityResultRegistry = registre }
        compose.setContent {
            CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) {
                ChildTheme { MessagesTab(ChatUi(loaded = true), object : ChildActions {}) }
            }
        }
        compose.onNodeWithContentDescription("Joindre").assertIsDisplayed().performClick()
        compose.onNodeWithText("Choisir un fichier son").performScrollTo().assertIsDisplayed()
        assertTrue(intents.isEmpty())
        compose.onNodeWithText("Enregistrer un vocal").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Fermer").performScrollTo().performClick()
        compose.onNodeWithContentDescription("Enregistrer un vocal").assertIsDisplayed().performClick()
        compose.waitForIdle()
        assertEquals(MediaStore.Audio.Media.RECORD_SOUND_ACTION, intents.first().action)
    }

    private fun retour(resultat: Int, data: Intent?, message: String) {
        compose.runOnIdle { assertTrue(registre.dispatchResult(code, resultat, data)) }
        compose.waitUntil(5_000) {
            compose.onAllNodesWithText(message, substring = true).fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText(message, substring = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("messages-envoyer").assertIsNotEnabled()
        compose.onNodeWithContentDescription("Joindre").assertIsDisplayed().performClick()
        compose.onNodeWithText("Choisir un fichier son").performScrollTo().performClick()
        assertEquals(Intent.ACTION_OPEN_DOCUMENT, intents.last().action)
    }

    @Test fun `le dictaphone est lancé même si le gestionnaire ne le voit pas`() {
        ouvrir()
        assertEquals(1, intents.size)
    }

    @Test fun `sans dictaphone le sélecteur ne propose que du son`() {
        absent = true
        ouvrir()
        assertEquals(2, intents.size)
        val choix = intents.last()
        assertEquals(Intent.ACTION_OPEN_DOCUMENT, choix.action)
        assertEquals(listOf("audio/*"), choix.getStringArrayExtra(Intent.EXTRA_MIME_TYPES)?.toList())
        compose.onNodeWithText("Pas de dictaphone", substring = true).performScrollTo().assertIsDisplayed()
    }

    @Test fun `retour vide du dictaphone`() {
        ouvrir()
        retour(Activity.RESULT_OK, Intent(), "ne nous a pas donné de vocal")
    }

    @Test fun `annulation dans le dictaphone`() {
        ouvrir()
        retour(Activity.RESULT_CANCELED, null, "ne nous a pas donné de vocal")
    }

    @Test fun `un refus de lecture permet de choisir le son sans autorisation supplémentaire`() {
        ShadowContentResolver.registerProviderInternal("dictaphone.fictif", object : ContentProvider() {
            override fun onCreate() = true
            override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
                selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
            override fun getType(uri: Uri): String = throw SecurityException("Lecture refusée")
            override fun insert(uri: Uri, values: ContentValues?): Uri? = error("écriture")
            override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = error("écriture")
            override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = error("écriture")
        })
        ouvrir()
        retour(Activity.RESULT_OK, Intent().setData(Uri.parse("content://dictaphone.fictif/1")), "Impossible de lire ce vocal")
    }
}
