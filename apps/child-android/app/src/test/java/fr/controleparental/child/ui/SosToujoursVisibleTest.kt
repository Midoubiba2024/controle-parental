package fr.controleparental.child.ui

import android.app.Activity
import android.content.res.Configuration
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.R
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.enforce.BlockReason
import fr.controleparental.child.enforce.PauseScreenModel
import fr.controleparental.child.enforce.PauseScreenView
import fr.controleparental.child.enforce.RequestAction
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.ui.components.TAG_EMERGENCY_TEXT
import fr.controleparental.child.ui.components.TAG_SOS_TEXT
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.theme.ChildTheme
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
 * LOT 16 — Invariant « le SOS et l'appel d'urgence (112) sont à UN appui et jamais masqués » :
 * vérifié par ASSERTIONS (pas seulement des captures), avec le texte du téléphone à 200 %,
 * sur un téléphone étroit (320 dp) et en paysage : sur l'accueil (préado et jeune enfant),
 * sur un autre onglet et sur l'écran de pause. « Visible » = entièrement dans l'écran, non
 * rogné par le défilement, sans texte qui déborde, et « SOS » jamais coupé en deux.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class SosToujoursVisibleTest {

    @get:Rule
    val compose = createComposeRule()

    private fun afficher(state: ChildUiState, tab: ChildTab, fontScale: Float = 2f) {
        compose.setContent {
            ChildTheme {
                val d = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale)) {
                    // Même suivi du bloc SOS que l'appli (barre épinglée dès qu'il n'est plus entier).
                    var fraction by remember { mutableStateOf<Float?>(null) }
                    ChildApp(state, ChildActions.NONE, tab, onTab = {}, sosCardFraction = fraction, onSosCardVisible = { fraction = it })
                }
            }
        }
        compose.waitForIdle()
    }

    private fun texteLayout(n: SemanticsNode): TextLayoutResult? {
        val action = n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action ?: return null
        val out = mutableListOf<TextLayoutResult>()
        action(out)
        return out.firstOrNull()
    }

    /** Un nœud repéré par [tag] est ENTIÈREMENT à l'écran, sans texte rogné. */
    private fun entierementVisible(tag: String, quoi: String, uneSeuleLigne: Boolean) {
        val ecran = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val noeuds = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes()
        val details = noeuds.map { n ->
            val b = n.boundsInRoot
            val layout = texteLayout(n)
            val entier = n.size.height > 0 && b.height >= n.size.height - 1f && b.width >= n.size.width - 1f &&
                b.top >= ecran.top - 1f && b.bottom <= ecran.bottom + 1f && b.left >= ecran.left - 1f && b.right <= ecran.right + 1f
            // Texte lisible : aucune ligne tronquée, rien qui dépasse en largeur (le léger
            // dépassement VERTICAL d'interligne, sans effet visible, n'est pas un texte rogné),
            // et le mot « SOS » sur une seule ligne.
            // Largeur RÉELLE des lignes écrites (et non le drapeau didOverflowWidth, qui se
            // déclenche sur un simple arrondi sous Robolectric).
            val largeurEcrite = layout?.let { l -> (0 until l.lineCount).maxOfOrNull { l.getLineRight(it) - l.getLineLeft(it) } } ?: 0f
            val lisible = layout != null && !layout.multiParagraph.didExceedMaxLines &&
                largeurEcrite <= layout.size.width + 1f && (!uneSeuleLigne || layout.lineCount == 1)
            Triple(
                entier && lisible, b,
                "taille=${n.size} texte=${layout?.size} écrit=$largeurEcrite lignes=${layout?.lineCount} entier=$entier lisible=$lisible",
            )
        }
        assertTrue("$quoi : aucun exemplaire entièrement visible et lisible ($details, écran $ecran)", details.any { it.first })
    }

    private fun verifierSosEt112() {
        entierementVisible(TAG_SOS_TEXT, "Bouton SOS", uneSeuleLigne = true)
        entierementVisible(TAG_EMERGENCY_TEXT, "Appel d'urgence 112", uneSeuleLigne = false)
    }

    // --- Téléphone étroit (320 dp), texte à 200 % ------------------------------------

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitAccueilPreado() { afficher(ScreenFixtures.state(), ChildTab.HOME); verifierSosEt112() }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitAccueilJeuneEnfant() { afficher(ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD), ChildTab.HOME); verifierSosEt112() }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitAutreOnglet() { afficher(ScreenFixtures.state(), ChildTab.SETTINGS); verifierSosEt112() }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitSosEnvoye() { afficher(ScreenFixtures.state(sos = ScreenFixtures.sosEnvoye), ChildTab.HOME); verifierSosEt112() }

    // --- LOT 20 : carte des compléments du SOS (message, photos, « Appeler papa ») ----------
    // Elle s'ajoute SOUS le 112 : le SOS et l'appel d'urgence restent entiers et lisibles.

    private fun carteDesComplementsPresente() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val titre = ctx.getString(R.string.sos_extras_title)
        assertTrue("carte des compléments du SOS absente",
            compose.onAllNodesWithText(titre, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitSosAvecComplements() {
        afficher(ScreenFixtures.state(sos = ScreenFixtures.sosAvecComplements), ChildTab.HOME)
        carteDesComplementsPresente(); verifierSosEt112()
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitSosAvecComplementsJeuneEnfant() {
        afficher(ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD, sos = ScreenFixtures.sosAvecComplements), ChildTab.HOME)
        carteDesComplementsPresente(); verifierSosEt112()
    }

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun paysageSosAvecComplements() {
        afficher(ScreenFixtures.state(sos = ScreenFixtures.sosAvecComplements), ChildTab.HOME)
        carteDesComplementsPresente(); verifierSosEt112()
    }

    // --- Paysage (hauteur 360 dp), texte à 200 % --------------------------------------

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun paysageAccueilPreado() { afficher(ScreenFixtures.state(), ChildTab.HOME); verifierSosEt112() }

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun paysageAccueilJeuneEnfant() { afficher(ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD), ChildTab.HOME); verifierSosEt112() }

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun paysageAutreOnglet() { afficher(ScreenFixtures.state(), ChildTab.RULES); verifierSosEt112() }

    // --- « Mes données » ----------------------------------------------------------------

    @Test @Config(qualifiers = "w400dp-h860dp")
    fun ongletMesDonneesEtSesLignesDeTransparence() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        afficher(ScreenFixtures.state(), ChildTab.SHARED, fontScale = 1f)
        val titre = ctx.getString(R.string.mydata_title)
        // L'onglet (barre du bas) ET le titre de l'écran portent le nom des notices légales.
        assertTrue("« $titre » doit nommer l'onglet et l'écran",
            compose.onAllNodesWithText(titre, useUnmergedTree = true).fetchSemanticsNodes().size >= 2)
        for (id in listOf(
            R.string.shared_screen_title, R.string.shared_item_usage, R.string.shared_item_location, R.string.shared_item_sos,
            R.string.shared_item_alerts, R.string.shared_item_retention, R.string.shared_item_journal, R.string.shared_item_majority,
            R.string.shared_never_title,
        )) {
            val t = ctx.getString(id)
            assertTrue("« $titre » doit annoncer « $t »",
                compose.onAllNodesWithText(t, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        }
    }

    // --- Écran de pause (vues classiques) ----------------------------------------------

    private fun pauseUrgenceVisible(fontScale: Float) {
        val activity: Activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val conf = Configuration(activity.resources.configuration).apply { this.fontScale = fontScale }
        val ctx = activity.createConfigurationContext(conf)
        val vue = PauseScreenView(ctx)
        val racine = vue.newRoot()
        vue.populate(
            racine,
            PauseScreenModel(
                pkg = "fr.exemple.jeu", reason = BlockReason.LIMIT_GLOBAL, appLabel = "Jeu fictif",
                untilMinuteOfDay = null, limitMinutes = 120, request = RequestAction.EXTRA_TIME_GLOBAL,
                requestState = RequestState.PENDING, graceMinutes = 5,
            ),
            notice = "Consigne fictive assez longue pour pousser le contenu vers le bas de l'écran de pause.",
            canCall = true,
            actions = object : BlockOverlay.Actions {
                override fun onRequest(model: PauseScreenModel) {}
                override fun onGrace(model: PauseScreenModel) {}
                override fun onHome(model: PauseScreenModel) {}
                override fun onEmergency(model: PauseScreenModel) {}
            },
        )
        activity.setContentView(racine)
        shadowOf(Looper.getMainLooper()).idle()
        val bouton = racine.findViewWithTag<View>(PauseScreenView.TAG_EMERGENCY)
        assertTrue("bouton d'appel d'urgence absent", bouton != null && bouton.visibility == View.VISIBLE)
        val visible = Rect()
        val affiche = bouton.getGlobalVisibleRect(visible)
        assertTrue(
            "Écran de pause (texte ${(fontScale * 100).toInt()} %) : l'appel d'urgence doit être entièrement visible sans défiler " +
                "(visible $visible, taille ${bouton.width}×${bouton.height}, écran ${racine.width}×${racine.height})",
            affiche && visible.height() >= bouton.height && visible.width() >= bouton.width && bouton.height > 0,
        )
        val texte = bouton as TextView
        assertTrue("texte de l'appel d'urgence rogné", texte.layout != null && texte.lineCount * texte.lineHeight <= texte.height)
    }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun pauseEtroitTexte200() = pauseUrgenceVisible(2f)

    @Test @Config(qualifiers = "w720dp-h360dp-land")
    fun pausePaysageTexte200() = pauseUrgenceVisible(2f)
}
