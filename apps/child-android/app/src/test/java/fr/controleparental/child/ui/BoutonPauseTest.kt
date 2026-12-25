package fr.controleparental.child.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.R
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * LOT 36 — Bouton « Mettre en pause » / « Reprendre l'analyse », tel que l'enfant le voit :
 * « Envoi… » tant que la réponse n'est pas là (un autre appui ne fait rien), puis le nouvel
 * état, ou un message clair si l'envoi a échoué. La logique : SafetyPauseControllerTest.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class BoutonPauseTest {

    @get:Rule
    val compose = createComposeRule()

    private var etat by mutableStateOf(ScreenFixtures.state())
    private var appuis = 0

    private fun texte(id: Int) = ApplicationProvider.getApplicationContext<Context>().getString(id)

    private fun afficher() {
        val gestes = object : ChildActions {
            override fun toggleSafetyPause() { appuis++ }
        }
        compose.setContent {
            ChildTheme { ChildApp(etat, gestes, ChildTab.SHARED, onTab = {}, sosCardFraction = null, onSosCardVisible = {}) }
        }
    }

    private fun libelle() = compose.onNodeWithTag("pause-bouton").performScrollTo().fetchSemanticsNode()
        .config[SemanticsProperties.Text].single().text

    private fun echec() = compose.onAllNodesWithTag("pause-echec").fetchSemanticsNodes()
        .map { it.config[SemanticsProperties.Text].single().text }

    @Test
    fun `« Envoi… » pendant l'envoi, puis le nouvel état`() {
        etat = ScreenFixtures.pause(active = false)
        afficher()
        assertEquals(texte(R.string.safety_pause), libelle())
        compose.onNodeWithTag("pause-bouton").performClick()
        assertEquals(1, appuis)

        etat = ScreenFixtures.pause(active = false, busy = true)
        assertEquals("Envoi…", libelle())
        compose.onNodeWithTag("pause-bouton").assertIsNotEnabled().performClick()
        assertEquals("un appui pendant l'envoi ne relance rien", 1, appuis)

        etat = ScreenFixtures.pause(active = true)
        assertEquals(texte(R.string.safety_resume), libelle())
        compose.onNodeWithTag("pause-bouton").assertIsEnabled()
        assertEquals(emptyList<String>(), echec())
    }

    @Test
    fun `échec - un message clair, l'état réel et le bouton pour réessayer`() {
        etat = ScreenFixtures.pause(active = true, failure = R.string.safety_resume_failed)
        afficher()
        assertEquals(listOf(texte(R.string.safety_resume_failed)), echec())
        assertEquals("toujours en pause : le bouton propose toujours de reprendre", texte(R.string.safety_resume), libelle())
        compose.onNodeWithTag("pause-bouton").assertIsEnabled().performClick()
        assertEquals(1, appuis)
    }
}
