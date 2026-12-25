package fr.controleparental.child.ui

import android.content.Context
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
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
 * LOT 30 — L'enfant SAIT que le relevé part chaque minute quand ses parents ont leur
 * application ouverte : phrase permanente dans « Partagé », et ligne « En ce moment… »
 * seulement pendant que c'est vrai.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w400dp-h860dp")
class DirectTransparenceTest {

    @get:Rule
    val compose = createComposeRule()

    private fun nombre(texte: Int): Int {
        val attendu = ApplicationProvider.getApplicationContext<Context>().getString(texte)
        return compose.onAllNodesWithText(attendu, useUnmergedTree = true).fetchSemanticsNodes().size
    }

    private fun afficher(enDirect: Boolean) {
        val base = ScreenFixtures.state()
        val state = base.copy(shared = base.shared.copy(directNow = enDirect))
        compose.setContent {
            ChildTheme { ChildApp(state, ChildActions.NONE, ChildTab.SHARED, onTab = {}, sosCardFraction = 1f, onSosCardVisible = {}) }
        }
        compose.waitForIdle()
    }

    @Test fun consoleFermeeLaPhrasePermanenteSeule() {
        afficher(enDirect = false)
        assertEquals("phrase permanente", 1, nombre(R.string.report_direct_rule))
        assertEquals("rien n'est affirmé sur le moment présent", 0, nombre(R.string.report_direct_now))
    }

    @Test fun consoleOuverteLaLigneEnDirectEnPlus() {
        afficher(enDirect = true)
        assertEquals(1, nombre(R.string.report_direct_rule))
        assertEquals(1, nombre(R.string.report_direct_now))
    }
}
