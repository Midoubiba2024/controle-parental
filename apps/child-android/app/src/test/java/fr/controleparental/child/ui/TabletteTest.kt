package fr.controleparental.child.ui

import android.app.Activity
import android.graphics.Rect
import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import fr.controleparental.child.attention.AttentionViews
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.enforce.BlockReason
import fr.controleparental.child.enforce.PauseScreenModel
import fr.controleparental.child.enforce.PauseScreenView
import fr.controleparental.child.enforce.RequestAction
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.ui.components.ContentMaxWidth
import fr.controleparental.child.ui.components.TAG_EMERGENCY_TEXT
import fr.controleparental.child.ui.components.TAG_SOS_TEXT
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Tablettes (demande du parent, 25/12/2026) — sur un grand écran, debout ou couché, le contenu de
 * l'application reste centré dans une largeur confortable, et le SOS comme l'appel d'urgence (112)
 * restent entiers à l'écran. Les écrans posés par-dessus (pause, message, sonnerie) suivent la
 * tablette quand elle tourne : l'appel d'urgence n'y est jamais étiré ni écrasé.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class TabletteTest {

    @get:Rule
    val compose = createComposeRule()

    private fun noeuds(repere: String) = compose.onAllNodesWithTag(repere, useUnmergedTree = true).fetchSemanticsNodes()

    private fun SemanticsNode.texte() = config.getOrNull(SemanticsProperties.Text).orEmpty().joinToString { it.text }

    /** Chaque onglet, chaque page de « Mes données » : rien ne sort de la colonne centrée. */
    private fun contenuCentre() {
        var etat by mutableStateOf(ScreenFixtures.state())
        var onglet by mutableStateOf(ChildTab.HOME)
        compose.setContent {
            ChildTheme { ChildApp(etat, ChildActions.NONE, onglet, onTab = {}, onSosCardVisible = {}) }
        }
        val avecPage = listOf(ComplianceFixtures.assent(young = true), ComplianceFixtures.journalPage, ComplianceFixtures.requestsPage)
        val ecrans = ChildTab.entries.map { Triple("$it", ScreenFixtures.state(), it) } +
            Triple("accueil du jeune enfant", ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD), ChildTab.HOME) +
            avecPage.map { Triple("page ${it.page}", ComplianceFixtures.with(ScreenFixtures.state(), it), ChildTab.SHARED) }
        for ((nom, s, t) in ecrans) {
            etat = s
            onglet = t
            compose.waitForIdle()
            val ecran = compose.onRoot().fetchSemanticsNode().boundsInRoot
            val colonne = with(compose.density) { ContentMaxWidth.toPx() }
            val marge = (ecran.width - colonne) / 2
            assertTrue("$nom : l'essai doit se jouer sur un écran plus large que la colonne (${ecran.width} px)", marge > 0f)
            // La barre des onglets, elle, prend toute la largeur : on regarde ce qui est au-dessus.
            val basDuContenu = compose.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab), useUnmergedTree = true)
                .fetchSemanticsNodes().minOf { it.boundsInRoot.top }
            val textes = compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true)
                .fetchSemanticsNodes().filter { it.boundsInRoot.height > 0f && it.boundsInRoot.top < basDuContenu }
            assertTrue("$nom : ${textes.size} texte(s) à l'écran", textes.size >= 4)
            for (n in textes) {
                val b = n.boundsInRoot
                assertTrue("$nom : « ${n.texte()} » sort de la colonne centrée ($b, écran $ecran)", b.left >= marge - 1f && b.right <= ecran.width - marge + 1f)
            }
            // Le SOS et le 112 : une fois sur l'accueil, entiers et centrés ; nulle part ailleurs.
            for ((repere, quoi) in listOf(TAG_SOS_TEXT to "le SOS", TAG_EMERGENCY_TEXT to "l'appel d'urgence")) {
                val vus = noeuds(repere)
                assertEquals("$nom : $quoi", if (t == ChildTab.HOME) 1 else 0, vus.size)
                assertTrue("$nom : $quoi n'est pas entier à l'écran", vus.all { it.size.height > 0 && it.boundsInRoot.height >= it.size.height - 1f })
            }
            if (t == ChildTab.HOME) {
                val sos = noeuds("sos-bouton").single().boundsInRoot
                val appel = noeuds("urgence-bouton").single().boundsInRoot
                assertEquals("$nom : barre SOS centrée", ecran.width / 2, (sos.left + appel.right) / 2, 2f)
                assertTrue(sos.left >= marge && appel.right <= ecran.width - marge && sos.right < appel.left)
            }
        }
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-land")
    fun `tablette couchée - tout le contenu est centré, le SOS et le 112 sont à l'écran`() = contenuCentre()

    @Test @Config(qualifiers = "w800dp-h1280dp")
    fun `tablette debout - tout le contenu est centré, le SOS et le 112 sont à l'écran`() = contenuCentre()

    // --- Écrans posés par-dessus : pause, message des parents, sonnerie ---------------------

    private fun largeurDeLUrgence(quoi: String, repere: String, construire: (Activity) -> View) {
        val activity: Activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val racine = construire(activity)
        activity.setContentView(racine)
        shadowOf(Looper.getMainLooper()).idle()
        val dp = activity.resources.displayMetrics.density
        val bouton = racine.findViewWithTag<View>(repere)
        fun verifier(moment: String, attenduDp: Int) {
            val cadre = Rect(0, 0, bouton.width, bouton.height).also { (racine as android.view.ViewGroup).offsetDescendantRectToMyCoords(bouton, it) }
            assertEquals("$quoi, $moment : largeur de l'appel d'urgence", attenduDp * dp, bouton.width.toFloat(), 2 * dp)
            assertEquals("$quoi, $moment : appel d'urgence centré", racine.width / 2f, cadre.exactCenterX(), 2 * dp)
            assertTrue("$quoi, $moment : appel d'urgence entier à l'écran ($cadre)", bouton.height > 0 && cadre.top >= 0 && cadre.bottom <= racine.height)
        }
        fun tourner(largeurDp: Int, hauteurDp: Int) {
            val l = (largeurDp * dp).toInt()
            val h = (hauteurDp * dp).toInt()
            racine.measure(View.MeasureSpec.makeMeasureSpec(l, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
            racine.layout(0, 0, l, h)
        }
        verifier("tablette couchée", ReadableColumn.MAX_CONTENT_DP)
        tourner(600, 1000)
        verifier("petite tablette debout", 600 - 48)
        tourner(360, 740)
        verifier("largeur d'un téléphone", 360 - 48)
        tourner(1280, 800)
        verifier("de nouveau couchée", ReadableColumn.MAX_CONTENT_DP)
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-land")
    fun `écran de pause - l'appel d'urgence suit la tablette qui tourne`() =
        largeurDeLUrgence("Pause", PauseScreenView.TAG_EMERGENCY) { ctx ->
            val vue = PauseScreenView(ctx)
            vue.newRoot().also { racine ->
                vue.populate(
                    racine,
                    PauseScreenModel(
                        pkg = "fr.exemple.jeu", reason = BlockReason.LIMIT_GLOBAL, appLabel = "Jeu fictif",
                        untilMinuteOfDay = null, limitMinutes = 120, request = RequestAction.EXTRA_TIME_GLOBAL,
                        requestState = RequestState.PENDING, graceMinutes = 5,
                    ),
                    notice = null, canCall = true,
                    actions = object : BlockOverlay.Actions {
                        override fun onRequest(model: PauseScreenModel) {}
                        override fun onGrace(model: PauseScreenModel) {}
                        override fun onHome(model: PauseScreenModel) {}
                        override fun onEmergency(model: PauseScreenModel) {}
                    },
                )
            }
        }

    @Test @Config(qualifiers = "w1280dp-h800dp-land")
    fun `message des parents - l'appel d'urgence suit la tablette qui tourne`() =
        largeurDeLUrgence("Message", AttentionViews.TAG_EMERGENCY) { ctx ->
            AttentionViews.message(ctx, "À table !", receivedWallMs = 0L, onRead = {}, onEmergency = {})
        }

    @Test @Config(qualifiers = "w1280dp-h800dp-land")
    fun `sonnerie - l'appel d'urgence suit la tablette qui tourne`() =
        largeurDeLUrgence("Sonnerie", AttentionViews.TAG_EMERGENCY) { ctx ->
            AttentionViews.ring(ctx, 45_000L, onStop = {}, onEmergency = {}).root
        }
}
