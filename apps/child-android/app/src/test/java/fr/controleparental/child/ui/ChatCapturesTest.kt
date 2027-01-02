package fr.controleparental.child.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Les gestes qui amènent à chaque état de la messagerie ; [young] : à 6 ans, sinon à 12 ans. */
private typealias Gestes = ComposeContentTestRule.(young: Boolean) -> Unit

private fun ComposeContentTestRule.menuDuMessage() {
    onNodeWithText("Merci 👍").performSemanticsAction(SemanticsActions.OnClick)
    waitForIdle()
}

private fun ComposeContentTestRule.dansLeDialogue(text: String) {
    onNode(hasText(text) and hasAnyAncestor(isDialog())).performScrollTo().performClick()
    waitForIdle()
}

private fun ComposeContentTestRule.menuPlus(young: Boolean) {
    if (young) onNodeWithText("Plus").performClick() else onNodeWithContentDescription("Plus").performClick()
    waitForIdle()
}

@OptIn(ExperimentalRoborazziApi::class)
private fun ComposeContentTestRule.capturer(
    name: String, young: Boolean, dark: Boolean = false, texte: Float = 1f,
    depart: ChatUi = ChatFixtures.conversation, gestes: Gestes = {},
) {
    val state = ScreenFixtures.state(profile = if (young) AgeProfile.YOUNG_CHILD else AgeProfile.PRETEEN).copy(chat = depart)
    setContent {
        ChildTheme(darkTheme = dark) {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, texte)) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    ChildApp(state, ChildActions.NONE, ChildTab.MESSAGES, onTab = {}, onSosCardVisible = {})
                }
            }
        }
    }
    waitForIdle()
    gestes(young)
    waitForIdle()
    // L'écran entier : les menus et les confirmations sont des fenêtres à part.
    captureScreenRoboImage("build/outputs/roborazzi/messagerie-$name-${if (young) "6ans" else "12ans"}.png")
}

private val ETATS: Map<String, Gestes> = mapOf(
    "conversation" to {},
    "recherche" to { young ->
        if (young) {
            menuPlus(true)
            dansLeDialogue("Chercher")
        } else onNodeWithContentDescription("Chercher").performClick()
        waitForIdle()
        onNode(hasSetTextAction()).performTextInput("samedi")
    },
    "appui-long" to { menuDuMessage() },
    "selection" to { young ->
        menuDuMessage()
        dansLeDialogue(if (young) "Choisir plusieurs" else "Choisir plusieurs messages")
        onNodeWithText("Je mets mes chaussures 👟").performSemanticsAction(SemanticsActions.OnClick)
    },
    "confirmation" to { young ->
        menuDuMessage()
        dansLeDialogue(if (young) "Effacer" else "Effacer de mon téléphone")
    },
    "confirmation-tout" to { young ->
        menuPlus(young)
        dansLeDialogue(if (young) "Tout effacer" else "Effacer tout l’historique")
    },
    "plus" to { young -> menuPlus(young) },
    "joindre" to { onNodeWithContentDescription("Joindre").performClick() },
    "smileys" to { onNodeWithContentDescription("Ajouter un smiley").performClick() },
)

/** Captures de chaque état, à 6 et à 12 ans (données fictives). */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
class ChatCapturesTest(private val etat: String, private val young: Boolean) {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun capture() = compose.capturer(etat, young, gestes = ETATS.getValue(etat))

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}, jeune : {1}")
        fun cas(): List<Array<Any>> = ETATS.keys.flatMap { listOf(arrayOf<Any>(it, true), arrayOf<Any>(it, false)) }
    }
}

/** Les variantes : conversation vide, sombre, texte à 200 % et petit écran. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
class ChatVariantesCapturesTest {
    @get:Rule
    val compose = createComposeRule()

    @Test fun `vide à 6 ans`() = compose.capturer("vide", young = true, depart = ChatFixtures.vide)
    @Test fun `vide à 12 ans`() = compose.capturer("vide", young = false, depart = ChatFixtures.vide)
    @Test fun `sombre à 6 ans`() = compose.capturer("conversation-sombre", young = true, dark = true)
    @Test fun `sombre à 12 ans`() = compose.capturer("conversation-sombre", young = false, dark = true)
    @Test fun `200 % à 6 ans`() = compose.capturer("conversation-200", young = true, texte = 2f)
    @Test fun `200 % à 12 ans`() = compose.capturer("conversation-200", young = false, texte = 2f)

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
    fun `320 dp à 6 ans`() = compose.capturer("conversation-320", young = true)

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
    fun `320 dp à 12 ans`() = compose.capturer("conversation-320", young = false)
}
