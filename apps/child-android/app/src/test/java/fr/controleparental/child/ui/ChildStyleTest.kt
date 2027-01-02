package fr.controleparental.child.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.theme.Avatar
import fr.controleparental.child.ui.theme.ChildStyle
import fr.controleparental.child.ui.theme.ChildTheme
import fr.controleparental.child.ui.theme.Look
import fr.controleparental.child.ui.theme.StylePreferences
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w320dp-h640dp")
class ChildStyleTest {
    @get:Rule val compose = createComposeRule()

    @Test fun carreDuProfilReduitSansMetadonnees() {
        val source = android.graphics.Bitmap.createBitmap(720, 480, android.graphics.Bitmap.Config.ARGB_8888)
        source.eraseColor(android.graphics.Color.RED)
        android.graphics.Canvas(source).drawRect(200f, 20f, 640f, 460f, android.graphics.Paint().apply {
            color = android.graphics.Color.BLUE
        })
        val bytes = fr.controleparental.child.ui.tabs.SquareCrop(200, 20, 440).encode(source)!!
        org.junit.Assert.assertFalse(fr.controleparental.child.location.JpegMetadata.hasMetadata(bytes))
        val image = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        assertEquals(320, image.width)
        assertEquals(320, image.height)
        org.junit.Assert.assertTrue(android.graphics.Color.blue(image.getPixel(5, 5)) > 240)
    }

    @Test fun leTexteNeRetrecitJamais() {
        val style = ChildStyle(large = true)
        assertEquals(1.25f, style.scale(1f), 0f)
        assertEquals(2f, style.scale(2f), 0f)
    }

    @Test fun deuxAccesEtTroisChoixGardesSurLeTelephone() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        assertEquals(ChildStyle(), StylePreferences(context).read())
        val state = ScreenFixtures.state()
        var tab by mutableStateOf(ChildTab.HOME)
        compose.setContent {
            ChildTheme { ChildApp(state, ChildActions.NONE, tab, onTab = { tab = it }, onSosCardVisible = {}) }
        }
        fun tap(tag: String) = compose.onNodeWithTag(tag).performScrollTo().performClick()
        tap("accueil-style")
        tap("image-FOX")
        tap("palette-FOREST")
        tap("texte-grand")
        assertEquals(ChildStyle(Look.FOREST, Avatar.FOX, true), StylePreferences(context).read())
        compose.onNodeWithTag("onglet-accueil").performClick()
        compose.onNodeWithTag("sos-bouton").assertIsDisplayed()
        compose.onNodeWithTag("urgence-bouton").assertIsDisplayed()
        compose.onNodeWithTag("onglet-reglages").performClick()
        tap("appareil-style")
        for (tag in listOf("image-FOX", "palette-FOREST", "texte-grand")) {
            compose.onNodeWithTag(tag).performScrollTo().assertIsSelected()
        }
        tap("style-retour")
        compose.onNodeWithTag("appareil-style").performScrollTo().assertIsDisplayed()
    }
}
