package fr.controleparental.child.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.ui.tabs.CoranPage
import fr.controleparental.child.ui.tabs.PageParagraph
import fr.controleparental.child.ui.tabs.SuraName
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** En plus des écrans de téléphone, capturer toute la hauteur des passages demandés. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w400dp-h6500dp-mdpi")
class CoranPassagesTest {
    @get:Rule val compose = createComposeRule()

    @Test fun fatiha() = passage(1, 7)
    @Test fun baqara() = passage(2, 5)
    @Test fun yasin() = passage(36, 12)
    @Test fun rahman() = passage(55, 13)
    @Test fun ikhlas() = passage(112, 4)

    private fun passage(number: Int, end: Int) {
        val ui = CoranFixtures.ui().copy(open = number)
        val library = requireNotNull(ui.library)
        val sura = ui.index.sura(number)
        val intro = CoranPage(library, 1, 1..1, numbered = false)
        val pages = library.pages(sura).filter { it.first <= end }.map {
            CoranPage(library, number, it.first..minOf(end, it.last))
        }
        var dark by mutableStateOf(false)
        var zoom by mutableStateOf(1f)
        compose.setContent {
            ChildTheme(darkTheme = dark) {
                CompositionLocalProvider(LocalDensity provides Density(1f, zoom)) {
                    Surface(Modifier.width(400.dp).testTag("passage")) {
                        Column(Modifier.padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            SuraName(sura, title = true)
                            if (sura.showsBasmala) PageParagraph(intro, ui, 368f, basmala = true) { _, _ -> }
                            for (page in pages) PageParagraph(page, ui, 368f) { _, _ -> }
                        }
                    }
                }
            }
        }
        for (night in listOf(false, true)) for (scale in listOf(1f, 2f)) {
            compose.runOnIdle { dark = night; zoom = scale }
            compose.waitForIdle()
            val mode = if (night) "sombre" else "clair"
            val taille = (100 * scale).toInt()
            compose.onNodeWithTag("coran-aya-$end").fetchSemanticsNode().also {
                check(it.boundsInRoot.height > 0 && it.boundsInRoot.bottom < 6500f)
            }
            compose.onNodeWithTag("passage").captureRoboImage("build/outputs/roborazzi/passage-$number-$mode-$taille.png")
        }
    }
}
