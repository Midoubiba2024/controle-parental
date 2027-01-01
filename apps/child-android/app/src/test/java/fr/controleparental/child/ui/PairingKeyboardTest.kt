package fr.controleparental.child.ui

import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import fr.controleparental.child.R
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Codes fictifs. On passe par la connexion du vrai champ Compose, sans simuler onValueChange. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-w360dp-h740dp")
class PairingKeyboardTest {
    @get:Rule val compose = createComposeRule()

    private lateinit var vue: View
    private lateinit var connexion: InputConnection
    private lateinit var associer: String
    private var etat by mutableStateOf(PairingController.State())
    private var envoi: String? = null
    private val champ get() = compose.onNode(hasSetTextAction())
    private val bouton get() = compose.onNodeWithText(associer)
    private fun affichage() = champ.fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    private fun ouvrir(): StateRestorationTester {
        val restauration = StateRestorationTester(compose)
        restauration.setContent {
            vue = LocalView.current
            associer = stringResource(R.string.pairing_submit)
            ChildTheme {
                Column {
                    PairingForm(etat, blocked = false, legacyBlocked = false, hasError = etat.errorCode != null) {
                        envoi = it
                    }
                }
            }
        }
        connecter()
        return restauration
    }

    private fun connecter() {
        champ.performClick()
        connexion = compose.runOnIdle { checkNotNull(vue.onCreateInputConnection(EditorInfo())) }
    }

    private fun clavier(action: InputConnection.() -> Boolean) {
        compose.runOnIdle { assertTrue(connexion.action()) }
        compose.waitForIdle()
    }

    private fun composer(mot: String, attendu: String) {
        ouvrir()
        // Le clavier à suggestions remplace le mot en cours à chaque lettre.
        val etapes = (1..mot.length).map { taille ->
            clavier { setComposingText(mot.take(taille), 1) }
            affichage().replace("-", "")
        }
        assertEquals("Longueurs aux dix frappes", (1..10).toList(), etapes.map { it.length })
        assertTrue("Chaque préfixe est affiché une seule fois", etapes.all { attendu.startsWith(it) })
        compose.runOnIdle { assertTrue(connexion.getTextBeforeCursor(10, 0).toString() == mot) }
        clavier { finishComposingText() }
        bouton.assertIsEnabled().performClick()
        assertTrue(envoi == attendu)
    }

    @Test fun `les suggestions gardent les dix lettres avec O et L`() {
        composer("ABCOdLefgi", "ABC0D1EFG1")
    }

    @Test fun `la composition fonctionne aussi sans aucune lettre à convertir`() {
        composer("ABCDEFGHJK", "ABCDEFGHJK")
    }

    @Test fun `le clavier sans suggestions valide une lettre à la fois`() {
        ouvrir()
        for (lettre in "ABCOdLefgi") {
            bouton.assertIsNotEnabled()
            clavier { commitText(lettre.toString(), 1) }
        }
        assertTrue(affichage() == "ABC0D-1EFG1")
        bouton.assertIsEnabled().performClick()
        assertTrue(envoi == "ABC0D1EFG1")
    }

    @Test fun `effacer pendant la composition puis continuer`() {
        ouvrir()
        clavier { setComposingText("ABCO", 1) }
        clavier { setComposingText("ABC", 1) }
        assertTrue(affichage() == "ABC")
        clavier { setComposingText("ABCL", 1) }
        clavier { commitText("ABCL", 1) }
        assertTrue(affichage() == "ABC1")
    }

    @Test fun `corriger au milieu à cheval sur le tiret`() {
        ouvrir()
        clavier { commitText("ABCDEFGHJK", 1) }
        clavier { setSelection(4, 6) }
        clavier { setComposingText("o", 1) }
        clavier { setComposingText("oL", 1) }
        clavier { finishComposingText() }
        assertTrue(affichage() == "ABCD0-1GHJK")
        compose.runOnIdle { assertEquals(4, connexion.getTextAfterCursor(10, 0)?.length) }
    }

    @Test fun `coller un code complet au milieu du champ plein remplace tout`() {
        ouvrir()
        clavier { commitText("ABCDEFGHJK", 1) }
        clavier { setSelection(5, 5) }
        clavier { commitText("abcoD-lefgi", 1) }
        assertTrue(affichage() == "ABC0D-1EFG1")
        bouton.assertIsEnabled().performClick()
        assertTrue(envoi == "ABC0D1EFG1")
    }

    @Test fun `le refus du U et du message entier laisse la saisie intacte et annoncée`() {
        ouvrir()
        clavier { commitText("ABC", 1) }
        clavier { commitText("U", 1) }
        compose.onNodeWithText(vue.context.getString(R.string.pairing_code_rejected_char)).assertExists()
        assertTrue(affichage() == "ABC")
        clavier { commitText("Code : ABCDE-FGHJK", 1) }
        compose.onNodeWithText(vue.context.getString(R.string.pairing_code_paste_rejected)).assertExists()
        assertTrue(affichage() == "ABC")
        clavier { commitText("ABCDEFGHJK", 1) }
        clavier { commitText("Z", 1) }
        assertTrue(affichage() == "ABCDE-FGHJK")
    }

    @Test fun `chaque code périmé ou utilisé est effacé une seule fois même après rotation`() {
        val restauration = ouvrir()
        for (erreur in listOf("code_expired", "code_already_used")) {
            clavier { commitText("ABCDEFGHJK", 1) }
            bouton.assertIsEnabled()
            compose.runOnIdle { etat = PairingController.State(errorCode = erreur, errorSeq = etat.errorSeq + 1) }
            bouton.assertIsNotEnabled()
            assertTrue(affichage().isEmpty())
            clavier { commitText("oL", 1) }
            restauration.emulateSavedInstanceStateRestore()
            assertTrue(affichage() == "01")
            connecter()
        }
    }
}
