package fr.controleparental.child.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.ui.tabs.CoranActions
import fr.controleparental.child.ui.tabs.CoranTab
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Captures de relecture « Mon Coran » : Fatiha, Baqara 1-5, Yasin 1-12, Ar-Rahman 1-13,
 * Al-Ikhlas, en clair, sombre et 200 %.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w400dp-h860dp-xhdpi")
class CoranCapturesTest(private val scenario: Scenario) {

    class Scenario(val name: String, val sura: Int, val dark: Boolean, val fontScale: Float, val bookMode: Boolean = false) {
        override fun toString() = name
    }

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun capture() {
        compose.setContent {
            ChildTheme(darkTheme = scenario.dark) {
                val d = LocalDensity.current
                val ui = remember(scenario.sura, scenario.bookMode) {
                    CoranFixtures.ui().copy(open = scenario.sura, bookMode = scenario.bookMode)
                }
                CompositionLocalProvider(LocalDensity provides Density(d.density, scenario.fontScale)) {
                    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                        CoranTab(ui, CoranActions.NONE)
                    }
                }
            }
        }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/${scenario.name}.png")
        if (scenario.bookMode) {
            compose.onNodeWithTag("coran-grand").performClick()
            compose.onNodeWithTag("coran-sortir").assertIsDisplayed()
            compose.onNodeWithTag("coran-urgence").assertIsDisplayed()
            compose.onNodeWithTag("coran-plein-ecran").captureRoboImage(
                "build/outputs/roborazzi/grand-" + scenario.name + ".png",
            )
        }
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun scenarios(): List<Array<Any>> {
            val passages = listOf(
                "fatiha" to 1,
                "baqara-1-5" to 2,
                "yasin-1-12" to 36,
                "ar-rahman-1-13" to 55,
                "al-ikhlas" to 112,
            )
            val modes = listOf(
                Triple("clair-100", false, 1f),
                Triple("sombre-100", true, 1f),
                Triple("clair-200", false, 2f),
                Triple("sombre-200", true, 2f),
            )
            val out = mutableListOf<Array<Any>>()
            for ((nom, sourate) in passages) {
                for ((mode, dark, scale) in modes) {
                    out += arrayOf(Scenario("coran-tajwid-$nom-$mode", sourate, dark, scale))
                }
            }
            for ((mode, dark, scale) in modes) {
                out += arrayOf(Scenario("coran-livre-mulk-$mode", 67, dark, scale, bookMode = true))
                out += arrayOf(Scenario("coran-livre-baqara-1-5-$mode", 2, dark, scale, bookMode = true))
            }
            out += arrayOf(Scenario("coran-livre-fatiha-clair-100", 1, false, 1f, bookMode = true))
            out += arrayOf(Scenario("coran-livre-fatiha-sombre-100", 1, true, 1f, bookMode = true))
            return out
        }
    }
}
