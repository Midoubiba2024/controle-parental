package fr.controleparental.child.ui

import android.app.Activity
import com.github.takahirom.roborazzi.captureRoboImage
import android.content.res.Configuration
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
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
import fr.controleparental.child.location.SosDelivery
import fr.controleparental.child.location.SosFollow
import fr.controleparental.child.location.SosFollowStore
import fr.controleparental.child.ui.components.TAG_EMERGENCY_TEXT
import fr.controleparental.child.ui.components.TAG_SOS_TEXT
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.SosTexts
import fr.controleparental.child.ui.theme.ChildTheme
import kotlinx.coroutines.runBlocking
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
 * LOT 16 — Invariant « le SOS et l'appel d'urgence (112) ne sont jamais masqués », vérifié par
 * ASSERTIONS (pas seulement des captures), avec le texte du téléphone à 200 %, sur un téléphone
 * étroit (320 dp) et en paysage : sur l'accueil dès son ouverture (préado et jeune enfant) et sur
 * l'écran de pause. « Visible » = entièrement dans l'écran, non rogné par le défilement, sans
 * texte qui déborde, et « SOS » jamais coupé en deux.
 *
 * Demande du parent du 25/12/2026 : ces deux boutons n'existent qu'UNE fois, sur l'accueil ; les
 * autres pages n'en ont pas, et « Accueil » les ramène à l'écran en un appui.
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
                    ChildApp(state, ChildActions.NONE, tab, onTab = {}, onSosCardVisible = {})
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

    private fun combien(repere: String) = compose.onAllNodesWithTag(repere, useUnmergedTree = true).fetchSemanticsNodes().size

    private fun verifierSosEt112(envoi: Boolean = false) {
        for (repere in listOf("sos-bouton", "urgence-bouton")) assertEquals("« $repere » : un seul exemplaire", 1, combien(repere))
        entierementVisible(TAG_SOS_TEXT, "Bouton SOS", uneSeuleLigne = true)
        entierementVisible(TAG_EMERGENCY_TEXT, "Appel d'urgence 112", uneSeuleLigne = true)
        val paysage = compose.onRoot().fetchSemanticsNode().size.let { it.width > it.height }
        entierementVisible("explication-urgence", "Appel d'urgence", uneSeuleLigne = paysage)
        entierementVisible("explication-sos", "Alerter mes parents", uneSeuleLigne = paysage)
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val numero = fr.controleparental.child.Config.EMERGENCY_NUMBER
        fun texte(tag: String) = texteLayout(compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode())!!.layoutInput.text.text
        assertEquals(ctx.getString(R.string.sos_call_emergency, numero), texte("explication-urgence") + " " + texte(TAG_EMERGENCY_TEXT))
        assertEquals(ctx.getString(R.string.sos_button_big), texte(TAG_SOS_TEXT))
        assertEquals(ctx.getString(if (envoi) R.string.sos_sending else R.string.sos_button), texte("explication-sos"))
        val urgence = compose.onNodeWithTag("urgence-bouton").fetchSemanticsNode()
        assertEquals(ctx.getString(R.string.sos_call_emergency, numero), urgence.config[SemanticsProperties.Text].single().text)
        // Android ne transmet que le PREMIER texte d'un bouton : « SOS » et ce qu'il fait tiennent dans un seul.
        assertEquals(ctx.getString(R.string.sos_button_spoken, texte(TAG_SOS_TEXT), texte("explication-sos")),
            compose.onNodeWithTag("sos-bouton").fetchSemanticsNode().config[SemanticsProperties.Text].single().text)
        val sos = cadreSos()
        val appel = urgence.boundsInRoot
        val dp = compose.density.density
        for (tag in listOf(TAG_EMERGENCY_TEXT, "explication-urgence")) {
            val b = compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            assertTrue("$tag trop près du bord, $b dans $appel", b.left >= appel.left + 10 * dp - 1f && b.right <= appel.right - 10 * dp + 1f)
        }
        assertTrue(sos.width > appel.width && sos.right < appel.left)
        assertTrue(sos.height >= 60 * dp - 1f)
        assertEquals(sos.top, appel.top, 1f)
        assertEquals(sos.bottom, appel.bottom, 1f)
        val barre = compose.onNodeWithTag("barre-secours").fetchSemanticsNode().boundsInRoot
        val page = compose.onNodeWithTag("page-accueil").fetchSemanticsNode().boundsInRoot
        val onglets = compose.onNodeWithTag("onglet-accueil").fetchSemanticsNode().boundsInRoot
        assertTrue("La page passe sous la barre", page.bottom <= barre.top + 1f && page.height > 0f)
        assertTrue("Marge sous les boutons", onglets.top - appel.bottom >= 12 * dp - 1f)
        assertTrue("Barre trop haute : $barre", barre.height <= compose.onRoot().fetchSemanticsNode().size.height / 3f)
    }

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
    fun fleurEtTempsEntiersSansDefiler() {
        var etat by mutableStateOf(ScreenFixtures.state())
        compose.setContent { ChildTheme { ChildApp(etat, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) } }
        for (profil in listOf(AgeProfile.PRETEEN, AgeProfile.YOUNG_CHILD)) {
            etat = ScreenFixtures.state(profile = profil)
            compose.waitForIdle()
            verifierSosEt112()
            val numero = texteLayout(compose.onNodeWithTag(TAG_EMERGENCY_TEXT, useUnmergedTree = true).fetchSemanticsNode())!!.layoutInput
            val sos = texteLayout(compose.onNodeWithTag(TAG_SOS_TEXT, useUnmergedTree = true).fetchSemanticsNode())!!
            val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
            val appel = fr.controleparental.child.Config.EMERGENCY_NUMBER
            assertEquals(appel, numero.text.text)
            assertEquals(ctx.getString(R.string.sos_call_emergency, appel),
                compose.onNodeWithTag("urgence-bouton").fetchSemanticsNode().config[SemanticsProperties.Text].single().text)
            assertEquals(sos.layoutInput.style.fontSize, numero.style.fontSize)
            for (tag in listOf("horizon", "temps-restant")) {
                val n = compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode()
                assertTrue("$profil $tag : ${n.boundsInRoot}", n.size.height > 0 && n.boundsInRoot.height >= n.size.height - 1f)
            }
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/accueil-amana-360x800-${profil.name.lowercase()}.png")
        }
    }

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
    fun amanaEtroitDeuxTailles() {
        var scale by mutableStateOf(1f)
        val state = ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD)
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                    ChildApp(state, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {})
                }
            }
        }
        for (size in listOf(1f, 2f)) {
            scale = size
            compose.waitForIdle()
            verifierSosEt112()
            val urgence = compose.onNodeWithTag("urgence-bouton").fetchSemanticsNode().boundsInRoot
            assertTrue(cadreSos().right < urgence.left && cadreSos().top == urgence.top)
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/accueil-amana-320dp-${(size * 100).toInt()}.png")
        }
    }

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun secoursCoteACoteDeMemeHauteurMemeLeSoir() {
        var etat by mutableStateOf(ScreenFixtures.state())
        compose.setContent { ChildTheme { ChildApp(etat, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) } }
        for (profil in AgeProfile.entries) {
            etat = ScreenFixtures.state(profile = profil).copy(childName = null, today = etat.today.copy(localTime = etat.today.localTime.withHour(22)))
            compose.waitForIdle()
            verifierSosEt112()
            val urgence = compose.onNodeWithTag("urgence-bouton").fetchSemanticsNode().boundsInRoot
            val sos = cadreSos()
            assertTrue(sos.right < urgence.left && sos.width > urgence.width)
            assertEquals(sos.height, urgence.height, 1f)
            assertTrue(sos.height >= 60 * compose.density.density - 1f)
            val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
            assertEquals(1, compose.onAllNodesWithText(ctx.getString(R.string.home_evening)).fetchSemanticsNodes().size)
        }
    }

    // --- Téléphone étroit (320 dp), texte à 200 % ------------------------------------

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitAccueilPreado() { afficher(ScreenFixtures.state(), ChildTab.HOME); verifierSosEt112() }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitAccueilJeuneEnfant() { afficher(ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD), ChildTab.HOME); verifierSosEt112() }

    @Test @Config(qualifiers = "w320dp-h640dp")
    fun etroitSosEnvoye() { afficher(ScreenFixtures.state(sos = ScreenFixtures.sosEnvoye), ChildTab.HOME); verifierSosEt112() }

    // --- LOT 20 : carte des compléments du SOS (message, photos, « Appeler papa ») ----------
    // Elle défile indépendamment des secours : le SOS et l'appel d'urgence restent entiers et lisibles.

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

    // --- Une seule fois, sur l'accueil seulement (demande du 25/12/2026) --------------------

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `texte ordinaire - SOS et 112 entiers dès l'ouverture, sous un bonjour entier`() {
        var etat by mutableStateOf(ScreenFixtures.state())
        compose.setContent { ChildTheme { ChildApp(etat, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) } }
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        for (profil in listOf(AgeProfile.PRETEEN, AgeProfile.YOUNG_CHILD)) {
            etat = ScreenFixtures.state(profile = profil)
            compose.waitForIdle()
            verifierSosEt112()
            val bonjour = if (profil == AgeProfile.YOUNG_CHILD)
                etat.childName?.let { ctx.getString(R.string.home_young_greeting_name, it) } ?: ctx.getString(R.string.home_young_greeting)
                else etat.childName?.let { ctx.getString(R.string.home_greeting_name, it) } ?: ctx.getString(R.string.home_greeting)
            val n = compose.onAllNodesWithText(bonjour, useUnmergedTree = true).fetchSemanticsNodes().single()
            assertTrue("$profil : « $bonjour » est caché (${n.boundsInRoot}, ${n.size})", n.size.height > 0 && n.boundsInRoot.height >= n.size.height - 1f)
            assertTrue("$profil : le bonjour vient avant le SOS", n.boundsInRoot.bottom <= cadreSos().top)
        }
    }

    private fun cadreSos() = compose.onAllNodesWithTag("sos-bouton", useUnmergedTree = true).fetchSemanticsNodes().single().boundsInRoot

    @Test @Config(qualifiers = "w360dp-h740dp")
    fun `aucun bouton SOS ni 112 sur les autres pages`() {
        var etat by mutableStateOf(ScreenFixtures.state())
        var onglet by mutableStateOf(ChildTab.RULES)
        compose.setContent { ChildTheme { ChildApp(etat, ChildActions.NONE, onglet, onTab = {}, onSosCardVisible = {}) } }
        val pages = listOf(ComplianceFixtures.assent(young = true), ComplianceFixtures.journalPage, ComplianceFixtures.requestsPage)
        val ecrans = ChildTab.entries.filter { it != ChildTab.HOME }.map { it to ScreenFixtures.state() } +
            pages.map { ChildTab.HOME to ComplianceFixtures.with(ScreenFixtures.state(), it) }
        for ((t, s) in ecrans) {
            onglet = t
            etat = s
            compose.waitForIdle()
            assertEquals("$t, ${s.compliance.page} : boutons SOS ou 112", 0, combien("sos-bouton") + combien("urgence-bouton"))
        }
    }

    /** Accueil défilé jusqu'en bas : un appui sur « Accueil », ou y revenir d'un autre onglet, ramène le SOS. */
    @Test @Config(qualifiers = "w360dp-h640dp")
    fun `« Accueil » ramène le SOS et le 112 à l'écran`() {
        val etat = ScreenFixtures.state(profile = AgeProfile.PRETEEN).let { it.copy(messages = it.messages + it.messages.first().copy(id = "m0")) }
        var onglet by mutableStateOf(ChildTab.HOME)
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    ChildApp(etat, ChildActions.NONE, onglet, onTab = { onglet = it }, onSosCardVisible = {})
                }
            }
        }
        fun defiler() {
            compose.onNodeWithTag("messages-precedents").performScrollTo()
            compose.waitForIdle()
            assertTrue("la page doit avoir défilé", compose.onNodeWithTag("version-appli").fetchSemanticsNode().boundsInRoot.height < 1f)
            verifierSosEt112()
        }
        compose.waitForIdle()
        verifierSosEt112()
        defiler()
        compose.onNodeWithTag("onglet-accueil").performClick()
        compose.waitForIdle()
        verifierSosEt112()

        defiler()
        compose.onNodeWithTag("onglet-regles").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("onglet-accueil").performClick()
        compose.waitForIdle()
        verifierSosEt112()
    }

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp")
    fun barreEtroite() = verifierBarreFixe("320")

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp")
    fun barreOrdinaire() = verifierBarreFixe("360")

    @Test @Config(qualifiers = "fr-rFR-w400dp-h860dp")
    fun barreLarge() = verifierBarreFixe("400")

    @Test @Config(qualifiers = "fr-rFR-w720dp-h360dp-land")
    fun barrePaysage() = verifierBarreFixe("paysage")

    private fun verifierBarreFixe(format: String) {
        var etat by mutableStateOf(ScreenFixtures.state())
        var scale by mutableStateOf(1f)
        var dark by mutableStateOf(false)
        var visible: Float? = null
        compose.setContent {
            ChildTheme(darkTheme = dark) {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                    ChildApp(etat, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = { visible = it })
                }
            }
        }
        for (profil in listOf(AgeProfile.PRETEEN, AgeProfile.YOUNG_CHILD)) for (nuit in listOf(false, true)) for (zoom in listOf(1f, 2f)) {
            dark = nuit
            scale = zoom
            etat = ScreenFixtures.state(profile = profil)
            compose.onNodeWithTag("onglet-accueil").performClick()
            compose.waitForIdle()
            verifierSosEt112()
            assertEquals(null, visible)
            if (format != "paysage") {
                fun mesure(tag: String) = texteLayout(compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode())!!
                val titre = if (profil == AgeProfile.YOUNG_CHILD) 27f else 25f
                for (tag in listOf(TAG_SOS_TEXT, TAG_EMERGENCY_TEXT, "explication-sos", "explication-urgence")) {
                    val rendu = mesure(tag)
                    val taille = rendu.layoutInput.style.fontSize.value
                    val attendu = if (tag.startsWith("explication-")) 14f else titre
                    val detail = "$format dp $profil zoom=$zoom $tag ${taille}sp ${rendu.lineCount} ligne(s)"
                    assertEquals(detail, attendu, taille, 0.001f)
                    if (zoom == 1f && format != "320") assertTrue(detail, rendu.lineCount <= 2)
                    if (!nuit) println(detail)
                }
            }
            val origine = cadreSos()
            val avant = compose.onNodeWithTag("urgence-bouton").fetchSemanticsNode().boundsInRoot
            for ((nom, sos) in listOf("repos" to etat.sos, "envoi" to etat.sos.copy(busy = true), "echec" to ScreenFixtures.sosEchoue)) {
                etat = etat.copy(sos = sos)
                compose.waitForIdle()
                verifierSosEt112(envoi = sos.busy)
                assertEquals(origine, cadreSos())
                assertEquals(avant, compose.onNodeWithTag("urgence-bouton").fetchSemanticsNode().boundsInRoot)
                if (sos.failed) assertTrue("état ramené en haut", (visible ?: 0f) > 0f)
                val capture = zoom == 2f && profil == AgeProfile.YOUNG_CHILD && nuit == (format == "paysage")
                if (capture) compose.onRoot().captureRoboImage("build/outputs/roborazzi/barre-$format-$nom-200.png")
                compose.onNodeWithTag("fin-accueil").performScrollTo()
                compose.waitForIdle()
                verifierSosEt112(envoi = sos.busy)
                assertEquals(origine, cadreSos())
                assertEquals(avant, compose.onNodeWithTag("urgence-bouton").fetchSemanticsNode().boundsInRoot)
                val fin = compose.onNodeWithTag("fin-accueil").fetchSemanticsNode().boundsInRoot
                val barre = compose.onNodeWithTag("barre-secours").fetchSemanticsNode().boundsInRoot
                val defilement = compose.onNodeWithTag("page-accueil").fetchSemanticsNode()
                    .config[SemanticsProperties.VerticalScrollAxisRange]
                val cas = "$format $profil zoom=$zoom nuit=$nuit $nom, hauteur fin=${fin.height}, " +
                    "bas fin=${fin.bottom}, haut barre=${barre.top}"
                assertTrue("Repère de fin invisible, $cas", fin.height > 0f)
                assertTrue("La page dépasse sous la barre, $cas", fin.bottom <= barre.top + 1f)
                assertEquals("Défilement incomplet, $cas", defilement.maxValue(), defilement.value(), 1f)
                if (sos.failed) assertEquals("les boutons ne prouvent pas la lecture", 0f, visible)
                if (capture && sos.failed) compose.onRoot().captureRoboImage("build/outputs/roborazzi/barre-$format-defile-200.png")
            }
        }
    }

    private val aide = ScreenFixtures.sosAvecComplements.copy(
        stage = SosTexts.stageRes(SosDelivery.Stage.HELP_COMING, false, SosDelivery.Advice.NONE),
        advice = null, showCallSomeone = false,
    )

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
    fun aideFixeDansTousLesOngletsJusquaLaCloture() {
        var onglet by mutableStateOf(ChildTab.HOME)
        var etat by mutableStateOf(ScreenFixtures.state(sos = ScreenFixtures.sosEnvoye))
        var sombre by mutableStateOf(false)
        compose.setContent {
            ChildTheme(darkTheme = sombre) {
                ChildApp(etat, ChildActions.NONE, onglet, onTab = {}, onSosCardVisible = {})
            }
        }
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val titre = ctx.getString(R.string.sos_notif_help_title)
        val phrase = ctx.getString(R.string.sos_notif_help_text)
        fun capture(nom: String) = compose.onRoot().captureRoboImage("build/outputs/roborazzi/aide-$nom.png")
        for (etape in SosDelivery.Stage.entries.filter { it < SosDelivery.Stage.HELP_COMING }) {
            etat = etat.copy(sos = aide.copy(stage = SosTexts.stageRes(etape, false, SosDelivery.Advice.NONE)))
            assertEquals(0, combien("aide-en-route"))
        }
        etat = etat.copy(sos = aide)
        val premier = compose.onNodeWithTag("aide-en-route").fetchSemanticsNode()
        assertEquals(0, combien("etat-sos"))
        carteDesComplementsPresente()
        entierementVisible("phrase-aide", phrase, false)
        capture("accueil")
        compose.onNodeWithTag("fin-accueil").performScrollTo()
        for (page in ChildTab.entries) {
            onglet = page
            val n = compose.onNodeWithTag("aide-en-route").fetchSemanticsNode()
            assertEquals(premier.id, n.id)
            assertEquals(premier.boundsInRoot, n.boundsInRoot)
            assertEquals(LiveRegionMode.Assertive, n.config[SemanticsProperties.LiveRegion])
            assertEquals("$titre. $phrase", n.config[SemanticsProperties.Text].single().text)
            assertEquals(1, compose.onAllNodesWithText(phrase, substring = true).fetchSemanticsNodes().size)
            if (page == ChildTab.RULES) capture("regles")
        }
        onglet = ChildTab.HOME
        etat = ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD, sos = aide.copy(alreadySent = true))
        assertEquals(1, combien("sos-deja-lance"))
        capture("jeune")
        sombre = true
        capture("sombre")
        etat = etat.copy(sos = ScreenFixtures.sosTermine)
        assertEquals(0, combien("aide-en-route"))
    }

    @Test @Config(qualifiers = "fr-rFR-w320dp-h568dp-xhdpi")
    fun aideSurPetitEcran() = verifierSecoursAvecAide("320")

    @Test @Config(qualifiers = "fr-rFR-w360dp-h800dp")
    fun accuseDepuisMesReglesSeulementQuandLeBandeauEstLisible() {
        val suivi = SosFollowStore(ApplicationProvider.getApplicationContext())
        val id = requireNotNull(aide.extrasSosId)
        var visible: String? = null
        var etat by mutableStateOf(ScreenFixtures.state(sos = ScreenFixtures.sosEnvoye))
        compose.setContent {
            ChildTheme {
                ChildApp(etat, ChildActions.NONE, ChildTab.RULES, onTab = {}, onSosCardVisible = {},
                    onHelpVisible = { visible = it })
            }
        }
        val envois = mutableListOf<String>()
        fun confirmer(ecran: Boolean?, appel: Boolean?, cible: String = id) {
            compose.waitForIdle()
            runBlocking {
                suivi.confirmHelpBanner(cible, visible, SosFollow.cardCanBeSeen(ecran, appel)) {
                    envois += it
                    true
                }
            }
        }
        confirmer(true, false)
        etat = etat.copy(sos = aide)
        confirmer(false, false)
        confirmer(true, true)
        confirmer(true, null)
        confirmer(null, false)
        confirmer(true, false, "autre-sos")
        assertTrue(envois.isEmpty())
        confirmer(true, false)
        assertEquals(listOf(id), envois)
        etat = etat.copy(sos = ScreenFixtures.sosTermine)
        confirmer(true, false)
        assertEquals(null, visible)
        assertEquals(listOf(id), envois)
    }

    @Test @Config(qualifiers = "fr-rFR-w568dp-h320dp-land-xhdpi")
    fun aideEnPaysage() = verifierSecoursAvecAide("paysage")

    private fun verifierSecoursAvecAide(format: String) {
        var etat by mutableStateOf(ScreenFixtures.state())
        var zoom by mutableStateOf(1f)
        var appuis = 0
        var numero: String? = null
        val gestes = object : ChildActions {
            override fun sos() { appuis++ }
            override fun dial(number: String?) { numero = number }
        }
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, zoom)) {
                    ChildApp(etat, gestes, ChildTab.HOME, onTab = {}, onSosCardVisible = {})
                }
            }
        }
        for (profil in listOf(AgeProfile.PRETEEN, AgeProfile.YOUNG_CHILD)) for (taille in listOf(1f, 2f)) {
            zoom = taille
            etat = ScreenFixtures.state(profile = profil)
            val avant = cadreSos()
            etat = etat.copy(sos = aide)
            entierementVisible("titre-aide", "Aide en route", false)
            verifierSosEt112()
            assertEquals(avant, cadreSos())
            val bandeau = compose.onNodeWithTag("aide-en-route").fetchSemanticsNode().boundsInRoot
            val page = compose.onNodeWithTag("page-accueil").fetchSemanticsNode().boundsInRoot
            assertTrue(bandeau.bottom <= page.top + 1f)
            if (taille == 2f) compose.onRoot().captureRoboImage("build/outputs/roborazzi/aide-$format-$profil-200.png")
            numero = null
            val avantAppui = appuis
            compose.onNodeWithTag("urgence-bouton").performClick()
            compose.onNodeWithTag("sos-bouton").performClick()
            compose.waitForIdle()
            assertEquals(fr.controleparental.child.Config.EMERGENCY_NUMBER, numero)
            assertEquals(avantAppui + 1, appuis)
        }
    }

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
