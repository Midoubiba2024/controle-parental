package fr.controleparental.child.ui

import android.content.Context
import android.graphics.BitmapFactory
import android.provider.Settings
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.unit.Density
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pinch
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.R
import fr.controleparental.child.coran.AyaRef
import fr.controleparental.child.coran.ListeningStep
import fr.controleparental.child.coran.ListeningUi
import fr.controleparental.child.coran.Tajwid
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.enforce.BlockReason
import fr.controleparental.child.enforce.PauseScreenModel
import fr.controleparental.child.enforce.PauseScreenView
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.tabs.CoranActions
import fr.controleparental.child.ui.tabs.CoranPage
import fr.controleparental.child.ui.tabs.CoranTab
import fr.controleparental.child.ui.tabs.CoranUi
import fr.controleparental.child.ui.tabs.ReadingClock
import fr.controleparental.child.ui.tabs.animationsReduced
import fr.controleparental.child.ui.tabs.highlightBoxes
import fr.controleparental.child.ui.tabs.pageTurnEffect
import fr.controleparental.child.ui.theme.ChildTheme
import fr.controleparental.child.ui.theme.Palette
import fr.controleparental.child.ui.theme.ink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** LOT Coran, étape 1 : ce que l'enfant voit et touche. Le son réel s'écoute sur un téléphone. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w360dp-h740dp")
class CoranTabTest {

    @get:Rule
    val compose = createComposeRule()

    private val contexte = ApplicationProvider.getApplicationContext<Context>()
    private var ui by mutableStateOf<CoranUi?>(null)
    private val faits = mutableListOf<String>()

    private val gestes = object : CoranActions {
        override fun open(sura: Int, aya: Int?) { ui = ui!!.copy(open = sura, selection = aya?.let { it..it }) }
        override fun close() { ui = ui!!.copy(open = null, selection = null) }
        override fun select(ayas: IntRange?) { ui = ui!!.copy(selection = ayas) }
        override fun showMeanings(on: Boolean) { ui = ui!!.copy(showMeanings = on) }
        override fun colors(on: Boolean) { ui = ui!!.copy(colors = on) }
        override fun naturalMadd(on: Boolean) { ui = ui!!.copy(naturalMadd = on) }
        override fun timer(on: Boolean) { ui = ui!!.copy(timer = on) }
        override fun bookMode(on: Boolean) { ui = ui!!.copy(bookMode = on) }
        override fun repeat(on: Boolean) { ui = ui!!.copy(repeat = on) }
        override fun textSize(size: Int) { ui = ui!!.copy(textSize = size) }
        override fun listen() { faits += "écouter ${ui!!.open}:${ui!!.selection}" }
        override fun stop() { faits += "arrêter" }
    }

    private fun ouvrirDepuisAccueil(libelle: String, capture: String) {
        var tab by mutableStateOf(ChildTab.HOME)
        compose.setContent {
            ChildTheme { ChildApp(ScreenFixtures.state(), ChildActions.NONE, tab, onTab = { tab = it }, onSosCardVisible = {}) }
        }
        val carte = compose.onNodeWithTag("accueil-coran")
        carte.performScrollTo()
        compose.onNodeWithText(libelle, useUnmergedTree = true).assertIsDisplayed()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/accueil-coran-$capture.png")
        carte.performClick()
        compose.waitForIdle()
        assertEquals(ChildTab.CORAN, tab)
        assertEquals(0, combien("coran-arreter"))
    }

    @Test fun sansMarquePageLaCarteProposeLesSourates() {
        contexte.getSharedPreferences("coran", Context.MODE_PRIVATE).edit().remove("sura").remove("aya").apply()
        ouvrirDepuisAccueil(contexte.getString(R.string.home_coran_choose), "choisir")
        assertEquals(1, combien("coran-liste"))
        assertEquals(0, combien("coran-reprendre"))
        assertEquals(1, combien("coran-sourate-1"))
    }

    @Test fun uneAyaHorsDeLaSourateRameneAuChoixSansLancerLaLecture() {
        contexte.getSharedPreferences("coran", Context.MODE_PRIVATE).edit().putInt("sura", 1).putInt("aya", 8).apply()
        ouvrirDepuisAccueil(contexte.getString(R.string.home_coran_choose), "hors-limites")
        assertEquals(1, combien("coran-liste"))
        assertEquals(0, combien("coran-reprendre"))
    }

    @Test fun laCarteRouvreLaDerniereAyaEtLongletGardeLaListe() {
        val library = CoranFixtures.ui().library!!
        contexte.getSharedPreferences("coran", Context.MODE_PRIVATE).edit().putInt("sura", 1).putInt("aya", 3).apply()
        ouvrirDepuisAccueil(contexte.getString(R.string.coran_resume, library.index.sura(1).phonetic, 3), "reprendre")
        compose.onNodeWithTag("coran-aya-3").assertIsSelected().assertTextEquals(library.text(AyaRef(1, 3)) + "\u00A0\u202E\u0663\u202C")
        compose.onNodeWithTag("onglet-accueil").performClick()
        compose.onNodeWithTag("onglet-coran").performClick()
        assertEquals(1, combien("coran-liste"))
        assertEquals(1, combien("coran-reprendre"))
    }

    private fun afficher(depart: CoranUi) {
        ui = depart
        compose.setContent { ChildTheme { CoranTab(ui!!, gestes) } }
        compose.waitForIdle()
    }

    /** Vérifier les pixels réellement peints, y compris le fond et le filtre monochrome. */
    private fun pixelsDuParagraphe(nom: String): IntArray {
        val fichier = "build/outputs/roborazzi/coran-$nom.png"
        compose.onRoot().captureRoboImage(fichier)
        val image = requireNotNull(BitmapFactory.decodeFile(fichier))
        val zone = compose.onNodeWithTag("coran-paragraphe-1").fetchSemanticsNode().boundsInRoot
        val largeur = zone.width.toInt()
        val hauteur = zone.height.toInt()
        val pixels = IntArray(largeur * hauteur)
        image.getPixels(pixels, 0, largeur, zone.left.toInt(), zone.top.toInt(), largeur, hauteur)
        image.recycle()
        return pixels
    }

    @Test
    fun couleursActivesParDefautEtDesactivablesSansChangerLesLettres() {
        afficher(CoranFixtures.ui().copy(open = 1))
        fun page(): TextLayoutResult {
            val mises = mutableListOf<TextLayoutResult>()
            compose.onNodeWithTag("coran-aya-1").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
            return mises.single()
        }
        val avant = page()
        assertTrue(avant.layoutInput.text.spanStyles.isNotEmpty())
        val couleurs = pixelsDuParagraphe("fatiha-avec-couleurs")
        for (regle in listOf(Tajwid.MADD_2, Tajwid.MADD_6, Tajwid.STOP, Tajwid.SILENT)) {
            assertTrue(regle.name, regle.ink(false).toInt() in couleurs)
        }
        compose.onNodeWithTag("coran-tajwid").performClick()
        compose.onNodeWithTag("coran-legende").assertIsDisplayed()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/coran-legende.png")
        compose.onNodeWithTag("coran-couleurs").performClick()
        compose.onNodeWithTag("coran-fermer-legende").performClick()
        val apres = page()
        val monochrome = pixelsDuParagraphe("fatiha-sans-couleurs")
        val encres = Tajwid.entries.map { it.ink(false).toInt() }.toSet()
        assertTrue(monochrome.none { it in encres })
        assertTrue(Palette.Clair.encre.toInt() in monochrome)
        assertEquals(couleurs.size, monochrome.size)
        // Là où la couleur est pleine, l'encre doit l'être aussi : même forme, au même endroit.
        // Tolérance de 2 sur 255 par canal : un bord couvert à 254/255 s'arrondit différemment selon
        // l'encre. Une lettre déplacée ou changée donnerait un écart de plusieurs dizaines.
        val encre = Palette.Clair.encre.toInt()
        for (i in couleurs.indices) if (couleurs[i] in encres) {
            val ecart = listOf(16, 8, 0).maxOf { canal ->
                kotlin.math.abs(((encre shr canal) and 0xFF) - ((monochrome[i] shr canal) and 0xFF))
            }
            assertTrue("encre au pixel $i : écart de $ecart", ecart <= 2)
        }
        assertEquals(avant.layoutInput.text.spanStyles.filter { it.item.brush == null }, apres.layoutInput.text.spanStyles)
        assertTrue(apres.layoutInput.text.spanStyles.none { it.item.brush != null })
        assertEquals(avant.layoutInput.text.text, apres.layoutInput.text.text)
        assertEquals(avant.lineCount, apres.lineCount)
        for (i in avant.layoutInput.text.indices) assertEquals(avant.getBoundingBox(i), apres.getBoundingBox(i))
    }

    @Test
    fun leSurlignageNeMasquePasLesLettres() {
        val depart = CoranFixtures.ui().copy(open = 1, selection = 1..7)
        afficher(depart)
        val p = Palette.Clair
        val choix = pixelsDuParagraphe("surlignage")
        assertTrue(choix.count { it == p.sarcelleDoux.toInt() } > choix.size / 3)
        assertTrue(choix.count { it == p.encre.toInt() } > 100)
        assertTrue(Tajwid.MADD_2.ink(false).toInt() in choix)
        ui = depart.copy(listening = ListeningUi(ListeningStep.PLAYING, 1, 1))
        compose.waitForIdle()
        val ecoute = pixelsDuParagraphe("surlignage-ecoute")
        assertTrue(p.attentionFond.toInt() in ecoute)
        assertTrue(p.sarcelleDoux.toInt() in ecoute)
        assertTrue(Tajwid.MADD_2.ink(false).toInt() in ecoute)
    }

    @Test
    fun toucherLaLettreColoreeChoisitSonAyaEtExpliqueLaRegle() {
        val depart = CoranFixtures.ui().copy(open = 1)
        afficher(depart)
        val mises = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-aya-1").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
        val allongement = depart.library!!.marks(AyaRef(1, 1)).spans.first { it.rule.code == '2' }
        val point = mises.single().getBoundingBox(allongement.start).center
        compose.onNodeWithTag("coran-paragraphe-1").performTouchInput { click(point) }
        compose.onNodeWithTag("coran-aya-1").assertIsSelected()
        compose.onNodeWithText(contexte.getString(R.string.coran_madd2)).assertIsDisplayed()
    }

    @Test
    fun allongementsNaturelsAllumesParDefautEtDesactivablesDansLaLegende() {
        val depart = CoranFixtures.ui().copy(open = 1)
        afficher(depart)
        assertTrue(ui!!.naturalMadd)
        fun page(): TextLayoutResult {
            val mises = mutableListOf<TextLayoutResult>()
            compose.onNodeWithTag("coran-aya-1").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
            return mises.single()
        }
        val avant = page()
        val debutAya5 = avant.layoutInput.text.text.indexOf(depart.library!!.text(AyaRef(1, 5)))
        assertTrue(debutAya5 > 0)
        // Toucher le ا de إِيَّاكَ (indice 5 de l'aya 5) explique la règle mad naturel.
        compose.onNodeWithTag("coran-paragraphe-1").performTouchInput {
            click(avant.getBoundingBox(debutAya5 + 5).center)
        }
        compose.onNodeWithTag("coran-aya-5").assertIsSelected()
        compose.onNodeWithText(contexte.getString(R.string.coran_madd2)).assertIsDisplayed()

        // L'interrupteur dans la légende est allumé par défaut et désactivable indépendamment.
        compose.onNodeWithTag("coran-tajwid").performClick()
        compose.onNodeWithText(contexte.getString(R.string.coran_natural_madd_hint)).assertIsDisplayed()
        compose.onNodeWithText(contexte.getString(R.string.coran_legend_hint)).assertIsDisplayed()
        assertTrue(contexte.getString(R.string.coran_natural_madd_hint).contains("\u2067ا\u00A0و\u00A0ي\u2069"))
        compose.onNodeWithTag("coran-madd-naturel").assertIsDisplayed().assertIsOn().performClick().assertIsOff()
        compose.onNodeWithTag("coran-fermer-legende").performClick()
        assertTrue(!ui!!.naturalMadd)

        // Les règles sources restent colorées (MADD_2 sur ٱلرَّحۡمَـٰنِ), les positions ne bougent pas,
        // et le ا de إِيَّاكَ n'affiche plus de règle au toucher.
        val apres = page()
        for (i in avant.layoutInput.text.indices) assertEquals(avant.getBoundingBox(i), apres.getBoundingBox(i))
        val pixelsSansNaturel = pixelsDuParagraphe("fatiha-sans-madd-naturel")
        assertTrue(Tajwid.MADD_2.ink(false).toInt() in pixelsSansNaturel)
        compose.onNodeWithTag("coran-paragraphe-1").performTouchInput {
            click(apres.getBoundingBox(debutAya5 + 5).center)
        }
        assertEquals(0, compose.onAllNodesWithTag("coran-legende").fetchSemanticsNodes().size)
        assertTrue(compose.onAllNodesWithText(contexte.getString(R.string.coran_madd2)).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun modeLectureDefilerParDefautEtCommeUnLivreTourneDeGaucheADroite() {
        afficher(CoranFixtures.ui())
        assertTrue(!ui!!.bookMode)
        compose.onNodeWithTag("coran-mode-defiler").assertIsSelected()
        compose.onNodeWithTag("coran-mode-livre").assertIsNotSelected().performClick()
        assertTrue(ui!!.bookMode)

        ui = ui!!.copy(open = 2)
        compose.waitForIdle()
        val pagesBaqara = ui!!.library!!.pages(ui!!.index.sura(2)).size
        compose.onNodeWithTag("coran-livre").assertIsDisplayed()
        compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 2, 1, pagesBaqara))
        compose.onNodeWithTag("coran-page-precedente").assertIsNotEnabled()
        compose.onNodeWithTag("coran-page-suivante").assertIsEnabled()

        // Tourner de gauche à droite avance à la page suivante (sens du mushaf).
        compose.onNodeWithTag("coran-livre").performTouchInput { swipeRight() }
        compose.waitForIdle()
        compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 3, 2, pagesBaqara))
        compose.onNodeWithTag("coran-aya-6").assertIsDisplayed()

        // Retour par glissé droite vers gauche.
        compose.onNodeWithTag("coran-livre").performTouchInput { swipeLeft() }
        compose.waitForIdle()
        compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 2, 1, pagesBaqara))

        // Boutons accessibles (TalkBack / appui simple).
        compose.onNodeWithTag("coran-page-suivante").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 3, 2, pagesBaqara))
        compose.onNodeWithTag("coran-page-precedente").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 2, 1, pagesBaqara))
    }

    @Test
    fun effetLivreCoupeSiAnimationsReduitesEtDefilementDansLaPageEnZoom() {
        val normal = pageTurnEffect(0.5f, reducedMotion = false)
        assertTrue(normal.alpha < 1f && normal.scale < 1f && normal.rotationY != 0f)
        val coupe = pageTurnEffect(0.5f, reducedMotion = true)
        assertEquals(1f, coupe.alpha, 0.0001f)
        assertEquals(1f, coupe.scale, 0.0001f)
        assertEquals(0f, coupe.rotationY, 0.0001f)

        val avant = Settings.Global.getFloat(contexte.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        try {
            Settings.Global.putFloat(contexte.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
            assertTrue(animationsReduced(contexte))
            afficher(CoranFixtures.ui().copy(open = 2, bookMode = true, textSize = 72))
            val pagesBaqara = ui!!.library!!.pages(ui!!.index.sura(2)).size
            // Défilement vertical dans la page zoomée sans changer de page.
            compose.onNodeWithTag("coran-page-contenu-0").performTouchInput { swipeUp() }
            compose.waitForIdle()
            compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 2, 1, pagesBaqara))
            compose.onNodeWithTag("coran-aya-5").performScrollTo().assertIsDisplayed()
            // Navigation par bouton sans animation quand le système réduit les animations.
            compose.onNodeWithTag("coran-page-suivante").performClick()
            compose.waitForIdle()
            compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 3, 2, pagesBaqara))
        } finally {
            Settings.Global.putFloat(contexte.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, avant)
        }
    }

    @Test
    fun boutonModeDansLaRangeeDuHautGardeLaHauteurDeLectureEtLaDerniereLigneDeLaFatiha() {
        afficher(CoranFixtures.ui().copy(open = 1))
        val bouton = compose.onNodeWithTag("coran-mode-livre-lecteur").assertIsDisplayed().fetchSemanticsNode()
        val retour = compose.onNodeWithTag("coran-retour").assertIsDisplayed().fetchSemanticsNode()
        assertEquals(listOf(contexte.getString(R.string.coran_mode_switch_book)), bouton.config[SemanticsProperties.ContentDescription])
        assertEquals(contexte.getString(R.string.coran_mode_scroll), bouton.config[SemanticsProperties.StateDescription])
        assertTrue(bouton.boundsInRoot.width >= 48f && bouton.boundsInRoot.height >= 48f)
        // Même rangée unique que « Sourates », sans agrandir la barre du haut ni le panneau d'écoute.
        assertEquals(retour.boundsInRoot.top, bouton.boundsInRoot.top, 1f)
        assertEquals(retour.boundsInRoot.bottom, bouton.boundsInRoot.bottom, 1f)

        val lecture = compose.onNodeWithTag("coran-lecture").fetchSemanticsNode().boundsInRoot
        val paragraphe = compose.onNodeWithTag("coran-paragraphe-1").fetchSemanticsNode().boundsInRoot
        assertEquals(retour.boundsInRoot.bottom, lecture.top, 1f)
        assertTrue("hauteur de lecture préservée : ${lecture.height}", lecture.height >= 400f)
        val mises = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-aya-1").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
        val rendu = mises.single()
        val derniereLigneBas = paragraphe.top + rendu.getLineBottom(rendu.lineCount - 1)
        assertTrue("dernière ligne de la Fatiha visible ($derniereLigneBas <= ${lecture.bottom})", derniereLigneBas <= lecture.bottom)
    }

    @Test
    fun boutonModeResteSurUneLigneA200Pourcent() {
        ui = CoranFixtures.ui().copy(open = 1)
        compose.setContent {
            ChildTheme {
                val d = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(d.density, 2f)) {
                    CoranTab(ui!!, gestes)
                }
            }
        }
        compose.waitForIdle()
        val bouton = compose.onNodeWithTag("coran-mode-livre-lecteur").assertIsDisplayed().fetchSemanticsNode()
        val retour = compose.onNodeWithTag("coran-retour").assertIsDisplayed().fetchSemanticsNode()
        val lecture = compose.onNodeWithTag("coran-lecture").fetchSemanticsNode().boundsInRoot
        assertEquals(retour.boundsInRoot.top, bouton.boundsInRoot.top, 1f)
        assertEquals(retour.boundsInRoot.bottom, bouton.boundsInRoot.bottom, 1f)
        assertEquals(retour.boundsInRoot.bottom, lecture.top, 1f)
        assertTrue(bouton.boundsInRoot.width >= 48f && bouton.boundsInRoot.height >= 48f)
    }

    @Test
    fun toucherUneAyaVisibleEnModeLivreNeFaitPasSauterLaPage() {
        // Aya 4 de la Fatiha (une ligne au milieu de l'écran, > 200 px sous le haut) : ne doit pas sauter.
        afficher(CoranFixtures.ui().copy(open = 1, bookMode = true, textSize = 36))
        val contenu = compose.onNodeWithTag("coran-page-contenu-0")
        val scrollAvant = contenu.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        val boiteAvant = compose.onNodeWithTag("coran-aya-4").assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue("aya 4 bien au-delà de 200 px : ${boiteAvant.top}", boiteAvant.top > 200f)
        compose.onNodeWithTag("coran-aya-4").performClick()
        compose.waitForIdle()
        val scrollApres = contenu.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        val boiteApres = compose.onNodeWithTag("coran-aya-4").fetchSemanticsNode().boundsInRoot
        assertEquals(4..4, ui!!.selection)
        assertEquals(scrollAvant, scrollApres, 0.5f)
        assertEquals(boiteAvant.top, boiteApres.top, 1f)
    }

    @Test
    fun ayaPlusHauteQueLaFenetreSeLitDepuisSonDebut() {
        // La plus longue aya du Coran, agrandie : elle ne tient pas dans la fenêtre.
        afficher(CoranFixtures.ui().copy(open = 2, bookMode = true, textSize = 72, selection = 282..282))
        compose.waitForIdle()
        val contenu = compose.onNodeWithTag("coran-livre").fetchSemanticsNode().boundsInRoot
        val mises = mutableListOf<TextLayoutResult>()
        val aya = compose.onNodeWithTag("coran-aya-282")
        aya.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
        // Elle est seule sur sa page (page 48 du mushaf) : le paragraphe entier est cette aya.
        assertTrue("aya plus haute que la fenêtre", mises.single().size.height > contenu.height)
        val debut = aya.fetchSemanticsNode().positionInRoot.y
        assertTrue("le début de l'aya est visible : $debut dans $contenu", debut >= contenu.top && debut < contenu.bottom)
    }

    @Test
    fun changerDeModeGardeLaPageLueDansLesDeuxSens() {
        afficher(CoranFixtures.ui().copy(open = 2, bookMode = false))
        val pagesBaqara = ui!!.library!!.pages(ui!!.index.sura(2)).size
        // 1. Défiler -> Comme un livre (sans aya choisie) : reste sur la 3e page de la sourate (page 4 du mushaf).
        compose.onNodeWithTag("coran-lecture").performScrollToIndex(3)
        compose.waitForIdle()
        compose.onNodeWithTag("coran-mode-livre-lecteur").performClick()
        compose.waitForIdle()
        assertTrue(ui!!.bookMode)
        compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 4, 3, pagesBaqara))
        compose.onNodeWithTag("coran-aya-17").assertIsDisplayed()

        // 2. Comme un livre -> Défiler (sans aya choisie) : avance d'une page (page 5 = ayas 25..29) puis repasse en Défiler.
        compose.onNodeWithTag("coran-page-suivante").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_page_position, 5, 4, pagesBaqara))
        compose.onNodeWithTag("coran-mode-livre-lecteur").performClick()
        compose.waitForIdle()
        assertTrue(!ui!!.bookMode)
        assertEquals(1, combien("coran-aya-25"))
    }

    @Test
    fun modeLivreProposeLaSourateSuivanteEtPrecedenteSansLaChargerSeule() {
        afficher(CoranFixtures.ui().copy(open = 1, bookMode = true))
        // Sourate 1 : pas de précédente, suivante = Al-Baqara proposée sans chargement automatique.
        assertEquals(0, combien("coran-sourate-precedente"))
        compose.onNodeWithTag("coran-sourate-suivante").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Al-Baqara", useUnmergedTree = true).assertIsDisplayed()
        compose.onNodeWithText("البقرة", useUnmergedTree = true).assertIsDisplayed()
        assertEquals(1, ui!!.open)

        compose.onNodeWithTag("coran-sourate-suivante").performClick()
        compose.waitForIdle()
        assertEquals(2, ui!!.open)
        // Sourate 2, page 1 : précédente = Al-Fatiha proposée en carte dans la page (sous le texte), suivante pas encore affichée.
        compose.onNodeWithTag("coran-sourate-precedente").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Al-Fatiha", useUnmergedTree = true).assertIsDisplayed()
        assertEquals(0, combien("coran-sourate-suivante"))

        compose.onNodeWithTag("coran-sourate-precedente").performClick()
        compose.waitForIdle()
        assertEquals(1, ui!!.open)

        // Sourate 114 : précédente proposée, pas de suivante.
        ui = ui!!.copy(open = 114, selection = null)
        compose.waitForIdle()
        assertEquals(1, combien("coran-sourate-precedente"))
        assertEquals(0, combien("coran-sourate-suivante"))
    }

    @Test fun souratePrecedenteDepuisLaFin() {
        afficher(CoranFixtures.ui().copy(open = 3, bookMode = true))
        val chapitre = ui!!.index.sura(2)
        val derniere = ui!!.library!!.pages(chapitre).last()
        val entete = compose.onNodeWithTag("coran-entete-arabe").fetchSemanticsNode().boundsInRoot
        val paraAvant = compose.onNodeWithTag("coran-paragraphe-1").fetchSemanticsNode().boundsInRoot
        assertTrue("le nom de la sourate reste en haut", entete.top < paraAvant.top)
        val lien = compose.onNodeWithTag("coran-sourate-precedente").performScrollTo().assertIsDisplayed()
        val paraApres = compose.onNodeWithTag("coran-paragraphe-1").fetchSemanticsNode().boundsInRoot
        assertTrue("la carte reste sous le texte", lien.fetchSemanticsNode().boundsInRoot.top >= paraApres.bottom - 1f)
        lien.performClick()
        compose.waitForIdle()
        assertEquals(2, ui!!.open)
        assertEquals(null, ui!!.selection)
        compose.onNodeWithTag("coran-aya-" + derniere.first).assertIsDisplayed()
        compose.onNodeWithTag("coran-page-suivante").assertIsNotEnabled()
    }

    @Test
    fun surlignageSansRectangleDetacheEnBoutDeLigne() {
        // Cas 1 : mode défiler, Al-Fatiha ayas 2..4 (l'aya 2 se coupe en fin de ligne 1).
        val depart = CoranFixtures.ui().copy(open = 1, selection = 2..4)
        afficher(depart)
        val mises = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-aya-1").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
        val rendu = mises.single()
        val page = CoranPage(depart.library!!, 1, 1..7)
        val aya2 = page.ayas.single { it.number == 2 }
        val boites = rendu.highlightBoxes(page.plain, aya2.start, aya2.end)
        assertTrue("aya 2 sur plusieurs lignes", boites.size >= 2)
        val fichier = "build/outputs/roborazzi/coran-surlignage-propre.png"
        compose.onRoot().captureRoboImage(fichier)
        val image = requireNotNull(BitmapFactory.decodeFile(fichier))
        val zone = compose.onNodeWithTag("coran-paragraphe-1").fetchSemanticsNode().boundsInRoot
        val surlignage = Palette.Clair.sarcelleDoux.toInt()
        var margeVerifiee = false
        for (b in boites) {
            val ligne = rendu.getLineForVerticalPosition((b.top + b.bottom) / 2f)
            assertTrue("bord gauche dans la ligne (${b.left} >= ${rendu.getLineLeft(ligne)})", b.left >= rendu.getLineLeft(ligne) - 1f)
            assertTrue("bord droit dans la ligne (${b.right} <= ${rendu.getLineRight(ligne)})", b.right <= rendu.getLineRight(ligne) + 1f)
            val margeGauche = rendu.getLineLeft(ligne).toInt() - 2
            if (margeGauche > 4) {
                margeVerifiee = true
                val haut = (zone.top + rendu.getLineTop(ligne)).toInt().coerceAtLeast(0)
                val bas = (zone.top + rendu.getLineBottom(ligne)).toInt().coerceAtMost(image.height)
                for (y in haut until bas) {
                    for (x in zone.left.toInt() until (zone.left.toInt() + margeGauche).coerceAtMost(image.width)) {
                        assertTrue("rectangle détaché ligne $ligne en ($x,$y)", image.getPixel(x, y) != surlignage)
                    }
                }
            }
        }
        image.recycle()
        assertTrue("au moins une ligne avec marge gauche contrôlée", margeVerifiee)

        // Cas 2 : mode livre, Al-Mulk aya 3.
        ui = depart.copy(open = 67, bookMode = true, selection = 3..3)
        compose.waitForIdle()
        val misesMulk = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-aya-3").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(misesMulk) }
        val renduMulk = misesMulk.single()
        val pageMulk = CoranPage(depart.library!!, 67, depart.library!!.pages(depart.index.sura(67)).first())
        val aya3 = pageMulk.ayas.single { it.number == 3 }
        for (b in renduMulk.highlightBoxes(pageMulk.plain, aya3.start, aya3.end)) {
            val ligne = renduMulk.getLineForVerticalPosition((b.top + b.bottom) / 2f)
            assertTrue(b.left >= renduMulk.getLineLeft(ligne) - 1f && b.right <= renduMulk.getLineRight(ligne) + 1f)
        }
    }

    @Test
    fun nomsEntiersEtPastillesTajwidA200PourcentSur360dp() {
        ui = CoranFixtures.ui().copy(open = 2, bookMode = true)
        compose.setContent {
            ChildTheme {
                val d = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(d.density, 2f)) {
                    CoranTab(ui!!, gestes)
                }
            }
        }
        compose.waitForIdle()
        // Pastilles tajwid à 200 % : description et état lus par TalkBack.
        val tajwid = compose.onNodeWithTag("coran-tajwid").assertIsDisplayed().fetchSemanticsNode()
        assertEquals(listOf(contexte.getString(R.string.coran_tajwid)), tajwid.config[SemanticsProperties.ContentDescription])
        assertEquals(contexte.getString(R.string.coran_colors_on), tajwid.config[SemanticsProperties.StateDescription])

        fun verifierEnteteEntier(phonetique: String, arabe: String) {
            compose.onNodeWithTag("coran-entete-phonetique").assertIsDisplayed().assertTextEquals(phonetique)
            compose.onNodeWithTag("coran-entete-arabe").assertIsDisplayed().assertTextEquals(arabe)
            val mises = mutableListOf<TextLayoutResult>()
            compose.onNodeWithTag("coran-entete-phonetique").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
            val layout = mises.single()
            assertEquals("nom phonétique sur une seule ligne : $phonetique", 1, layout.lineCount)
            assertTrue("nom phonétique entier sans coupure : $phonetique", !layout.hasVisualOverflow)
        }
        verifierEnteteEntier("Al-Baqara", "البقرة")

        // Consigne courte affichée sur 1 ou 2 lignes, phrase complète gardée pour TalkBack.
        val etat = compose.onNodeWithTag("coran-etat").assertIsDisplayed()
        etat.assertTextEquals(contexte.getString(R.string.coran_choose_hint_short))
        assertEquals(
            listOf(contexte.getString(R.string.coran_choose_hint)),
            etat.fetchSemanticsNode().config[SemanticsProperties.ContentDescription],
        )
        val misesEtat = mutableListOf<TextLayoutResult>()
        etat.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(misesEtat) }
        assertTrue("consigne courte sur 1 ou 2 lignes (${misesEtat.single().lineCount})", misesEtat.single().lineCount <= 2)

        ui = ui!!.copy(open = 67)
        compose.waitForIdle()
        verifierEnteteEntier("Al-Mulk", "الملك")
        compose.onNodeWithTag("coran-suite-page").assertIsDisplayed()

        // Numéro de page et « Suite de la page » plafonnés à 200 %, texte du Coran inchangé.
        val misesPage = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-numero-page").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(misesPage) }
        assertTrue("numéro de page plafonné à 200 %", misesPage.single().layoutInput.style.fontSize.value < 12f)
        val misesSuite = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-suite-page").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(misesSuite) }
        assertTrue("repère Suite de la page plafonné à 200 %", misesSuite.single().layoutInput.style.fontSize.value < 12f)
        val misesCoran = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-aya-1").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(misesCoran) }
        assertTrue("texte du Coran non plafonné à 200 %", misesCoran.single().layoutInput.style.fontSize.value >= 20f)

        // Plein écran à 200 % : « Sortir » et 112 toujours visibles et atteignables.
        compose.onNodeWithTag("coran-grand").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("coran-sortir").assertIsDisplayed()
        compose.onNodeWithTag("coran-urgence").assertIsDisplayed()
        compose.onNodeWithTag("coran-sortir").performClick()
    }

    @Test
    fun suiteDeLaPageNeFaitPasSauterLaHauteurDuContenu() {
        afficher(CoranFixtures.ui().copy(open = 67, bookMode = true))
        compose.onNodeWithTag("coran-suite-page").assertIsDisplayed()
        // À taille normale, l'enfant lit qu'il peut aussi glisser pour choisir plusieurs ayas.
        compose.onNodeWithTag("coran-etat").assertTextEquals(contexte.getString(R.string.coran_choose_hint))
        val hauteurEnHaut = compose.onNodeWithTag("coran-page-zone-0").fetchSemanticsNode().boundsInRoot.height
        assertTrue("hauteur utile mesurée en haut", hauteurEnHaut > 100f)

        compose.onNodeWithTag("coran-sourate-precedente").performScrollTo()
        compose.onNodeWithTag("coran-page-contenu-0").performTouchInput { swipeUp() }
        compose.waitForIdle()

        assertEquals("repère masqué et inactif en bas de page", 0, combien("coran-suite-page"))
        val hauteurEnBas = compose.onNodeWithTag("coran-page-zone-0").fetchSemanticsNode().boundsInRoot.height
        assertEquals("hauteur du contenu identique en haut et en bas", hauteurEnHaut, hauteurEnBas, 0.5f)
    }

    @Test @Config(qualifiers = "fr-rFR-w1200dp-h850dp-land-mdpi")
    fun doublePageJour() = doublePage(false)

    @Test @Config(qualifiers = "fr-rFR-w1200dp-h850dp-land-mdpi")
    fun doublePageNuit() = doublePage(true)

    private fun doublePage(nuit: Boolean) {
        val mode = if (nuit) "sombre" else "clair"
        ui = CoranFixtures.ui().copy(open = 67, bookMode = true, selection = 3..3)
        compose.setContent {
            ChildTheme(darkTheme = nuit) {
                androidx.compose.material3.Surface(color = androidx.compose.material3.MaterialTheme.colorScheme.background) {
                    CoranTab(ui!!, gestes)
                }
            }
        }
        fun verifier() {
            val droite = compose.onNodeWithTag("coran-page-contenu-0").assertIsDisplayed()
            val gauche = compose.onNodeWithTag("coran-page-contenu-1").assertIsDisplayed()
            assertTrue(droite.fetchSemanticsNode().boundsInRoot.left >= gauche.fetchSemanticsNode().boundsInRoot.right)
            compose.onNodeWithTag("coran-numero-page").assertTextEquals(contexte.getString(R.string.coran_pages_pair, 562, 563))
        }
        verifier()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/coran-double-$mode.png")
        compose.onNodeWithTag("coran-grand").performClick()
        verifier()
        compose.onNodeWithTag("coran-urgence").assertIsDisplayed()
        compose.onNodeWithTag("coran-sortir").assertIsDisplayed()
        compose.onNodeWithTag("coran-plein-ecran").captureRoboImage("build/outputs/roborazzi/coran-grand-double-$mode.png")
        compose.onNodeWithTag("coran-page-suivante").performClick()
        compose.waitForIdle()
        compose.onNodeWithTag("coran-page-contenu-2").assertIsDisplayed()
        compose.onNodeWithTag("coran-sortir").assertIsDisplayed().performClick()
    }

    @Test @Config(qualifiers = "fr-rFR-w640dp-h320dp-land-mdpi")
    fun commandesUrgenceEnPaysageEtTexteDouble() {
        ui = CoranFixtures.ui().copy(open = 2, bookMode = true)
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(1f, 2f)) { CoranTab(ui!!, gestes) }
            }
        }
        compose.onNodeWithTag("coran-grand").performClick()
        compose.onNodeWithTag("coran-urgence").assertIsDisplayed()
        compose.onNodeWithTag("coran-livre").assertIsDisplayed()
        compose.onNodeWithTag("coran-sortir").assertIsDisplayed().performClick()
    }

    @Test fun tempsSeulementPendantLaLectureEcranAllume() {
        val clock = ReadingClock(4000)
        assertEquals(4000L, clock.sample(0, true, true))
        assertEquals(6000L, clock.sample(2000, true, true))
        assertEquals(6000L, clock.sample(9000, true, false))
        assertEquals(6000L, clock.sample(19000, true, true))
        assertEquals(6500L, clock.sample(19500, false, true))
        assertEquals(6500L, clock.sample(22000, false, true))
    }

    @Test fun compteurFacultatifEtSortirResteVisible() {
        afficher(CoranFixtures.ui().copy(open = 1))
        assertEquals(0, combien("coran-temps"))
        compose.onNodeWithTag("coran-compteur").performScrollTo().performClick()
        compose.onNodeWithTag("coran-temps").assertIsDisplayed()
        compose.onNodeWithTag("coran-grand").performClick()
        compose.onNodeWithTag("coran-lecture").performTouchInput { swipeUp() }
        compose.onNodeWithTag("coran-sortir").assertIsDisplayed().performClick()
        compose.onNodeWithTag("coran-compteur").performScrollTo().performClick()
        assertEquals(0, combien("coran-temps"))
    }

    @Test fun lesDixHuitReglesDansLaLegende() {
        afficher(CoranFixtures.ui().copy(open = 1))
        compose.onNodeWithTag("coran-tajwid").performClick()
        compose.onNodeWithTag("coran-details").performScrollTo().performClick()
        compose.onNodeWithText(contexte.getString(R.string.coran_solar)).performScrollTo().assertIsDisplayed()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/coran-details.png")
    }

    @Test fun appuiLongEtGlissementEnDefilant() = selectionAuDoigt(false)
    @Test fun appuiLongEtGlissementDansLeLivre() = selectionAuDoigt(true)

    private fun selectionAuDoigt(livre: Boolean) {
        afficher(CoranFixtures.ui().copy(open = 1, bookMode = livre, textSize = 22))
        val root = compose.onRoot()
        fun centre(n: Int) = compose.onNodeWithTag("coran-aya-" + n).fetchSemanticsNode().boundsInRoot.center
        val debut = centre(1)
        val fin = centre(3)
        root.performTouchInput {
            down(debut)
            advanceEventTime(750)
            moveTo(debut)
            moveTo(fin)
            up()
        }
        compose.onNodeWithTag("coran-aya-1").assertIsSelected()
        compose.onNodeWithTag("coran-aya-2").assertIsSelected()
        compose.onNodeWithTag("coran-aya-3").assertIsSelected()
        assertEquals(1..3, ui!!.selection)
        root.captureRoboImage("build/outputs/roborazzi/coran-selection-$livre.png")
        compose.onNodeWithTag("coran-moins").performScrollTo().performClick()
        assertEquals(1..2, ui!!.selection)
    }

    private fun combien(repere: String) = compose.onAllNodesWithTag(repere, useUnmergedTree = true).fetchSemanticsNodes().size

    @Test
    fun `de la liste à l'aya - lire, choisir plusieurs ayas, écouter`() {
        afficher(CoranFixtures.ui())
        compose.onNodeWithTag("coran-sourate-1").performClick()
        val bibliotheque = ui!!.library!!
        compose.onNodeWithTag("coran-aya-1").assertTextEquals(bibliotheque.text(AyaRef(1, 1)) + "\u00A0\u202E\u0661\u202C")

        compose.onNodeWithTag("coran-ecouter").performScrollTo().performClick()
        assertEquals("sans choix : toute la sourate", listOf("écouter 1:null"), faits)

        compose.onNodeWithTag("coran-aya-2").performScrollTo().performClick()
        compose.onNodeWithTag("coran-aya-2").assertIsSelected()
        compose.onNodeWithTag("coran-plus").performScrollTo().performClick()
        assertEquals(2..3, ui!!.selection)
        compose.onNodeWithTag("coran-ecouter").performScrollTo().performClick()
        assertEquals("écouter 1:2..3", faits.last())
    }

    @Test
    fun `sens des mots - sous l'aya choisie seulement`() {
        afficher(CoranFixtures.ui().copy(open = 1, selection = 1..1))
        assertEquals(0, combien("coran-sens-1"))
        compose.onNodeWithTag("coran-sens").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(1, combien("coran-sens-1"))
        assertEquals(0, combien("coran-sens-2"))
    }

    @Test
    fun `zoom à deux doigts - écarter agrandit, rapprocher rétrécit, un doigt ne change rien`() {
        afficher(CoranFixtures.ui().copy(open = 2))
        val depart = ui!!.textSize
        val page = compose.onNodeWithTag("coran-lecture")
        page.performTouchInput { swipeUp() }
        compose.waitForIdle()
        assertEquals("un seul doigt fait défiler", depart, ui!!.textSize)

        fun pincer(de: Float, a: Float) {
            page.performTouchInput {
                pinch(center - Offset(0f, de), center - Offset(0f, a), center + Offset(0f, de), center + Offset(0f, a))
            }
            compose.waitForIdle()
        }
        pincer(de = 60f, a = 120f)
        val agrandi = ui!!.textSize
        assertTrue("écarter : $depart puis $agrandi", agrandi > depart)
        assertEquals("aucune aya choisie par erreur", null, ui!!.selection)
        pincer(de = 120f, a = 60f)
        assertTrue("rapprocher : $agrandi puis ${ui!!.textSize}", ui!!.textSize < agrandi)
        repeat(4) { pincer(de = 40f, a = 200f) }
        assertEquals("jamais au-delà de la plus grande taille", 72, ui!!.textSize)
    }

    @Test @Config(qualifiers = "fr-rFR-w320dp-h640dp")
    fun `plus grand zoom, petit téléphone - aucun mot du Coran n'est coupé en deux`() {
        // 7:129 contient le plus long mot du Coran dans cette police.
        afficher(CoranFixtures.ui().copy(open = 7, selection = 129..129, textSize = 72))
        val mises = mutableListOf<TextLayoutResult>()
        compose.onNodeWithTag("coran-aya-129").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(mises) }
        val page = mises.single()
        val texte = page.layoutInput.text.text
        assertTrue("l'aya tient sur plusieurs lignes", page.lineCount > 2)
        for (ligne in 0 until page.lineCount - 1) {
            val fin = page.getLineEnd(ligne)
            assertTrue("ligne ${ligne + 1} coupée dans un mot", texte[fin - 1].isWhitespace() || texte[fin].isWhitespace())
        }
    }

    @Test
    fun `pendant l'écoute - l'aya en cours et un seul gros bouton, Arrêter`() {
        afficher(CoranFixtures.ui().copy(open = 112, listening = ListeningUi(ListeningStep.YOUR_TURN, 112, 2)))
        compose.onNodeWithTag("coran-etat").assertTextEquals(contexte.getString(R.string.coran_your_turn, 2))
        assertEquals(0, combien("coran-ecouter"))
        compose.onNodeWithTag("coran-arreter").performClick()
        assertEquals(listOf("arrêter"), faits)
    }

    @Test
    fun `basmala - au-dessus de chaque sourate, sauf Al-Fatiha et At-Tawba`() {
        val depart = CoranFixtures.ui()
        afficher(depart)
        for ((sourate, attendu) in listOf(112 to 1, 9 to 0)) {
            ui = depart.copy(open = sourate)
            compose.waitForIdle()
            val basmalas = compose.onAllNodesWithTag("coran-basmala", useUnmergedTree = true).fetchSemanticsNodes()
            assertEquals("sourate $sourate", attendu, basmalas.size)
        }
    }

    @Test
    fun `petites sourates d'abord - la liste commence par la dernière`() {
        afficher(CoranFixtures.ui().copy(smallFirst = true))
        assertEquals(1, combien("coran-sourate-114"))
        compose.onNodeWithTag("coran-liste").performScrollToNode(hasTestTag("coran-sourate-1"))
        assertEquals(1, combien("coran-sourate-1"))
    }

    @Test
    fun `roue Appareil - à un appui depuis chaque page`() {
        var onglet by mutableStateOf(ChildTab.HOME)
        compose.setContent {
            ChildTheme { ChildApp(ScreenFixtures.state(), ChildActions.NONE, onglet, onTab = { onglet = it }, onSosCardVisible = {}) }
        }
        for (depart in ChildTab.entries - ChildTab.SETTINGS) {
            onglet = depart
            compose.waitForIdle()
            val roue = compose.onNodeWithTag("onglet-reglages")
            assertEquals("$depart", listOf(contexte.getString(R.string.nav_settings)), roue.fetchSemanticsNode().config[SemanticsProperties.ContentDescription])
            roue.performClick()
            compose.waitForIdle()
            assertEquals("depuis $depart", ChildTab.SETTINGS, onglet)
        }
    }

    @Test
    fun `« Appareil », cité par les notices, est écrit en toutes lettres dans Mes données`() {
        var onglet by mutableStateOf(ChildTab.SHARED)
        compose.setContent {
            ChildTheme { ChildApp(ScreenFixtures.state(), ChildActions.NONE, onglet, onTab = { onglet = it }, onSosCardVisible = {}) }
        }
        compose.onNodeWithTag("droits-appareil").assertTextContains(contexte.getString(R.string.nav_settings)).performScrollTo().performClick()
        assertEquals(ChildTab.SETTINGS, onglet)
    }

    @Test
    fun `écran de pause - « Lire le Coran » est proposé, l'appel d'urgence reste en premier`() {
        val activite = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val vue = PauseScreenView(activite)
        val racine = vue.newRoot()
        val appuis = mutableListOf<String>()
        vue.populate(
            racine,
            PauseScreenModel("fr.exemple.jeu", BlockReason.LIMIT_GLOBAL, "Jeu fictif", null, 120, null, RequestState.NONE, null),
            notice = null, canCall = true,
            actions = object : BlockOverlay.Actions {
                override fun onRequest(model: PauseScreenModel) {}
                override fun onGrace(model: PauseScreenModel) {}
                override fun onHome(model: PauseScreenModel) {}
                override fun onEmergency(model: PauseScreenModel) { appuis += "urgence" }
                override fun onCoran(model: PauseScreenModel) { appuis += "coran" }
            },
        )
        racine.findViewWithTag<View>(PauseScreenView.TAG_CORAN).performClick()
        assertEquals(listOf("coran"), appuis)
        assertTrue("l'appel d'urgence reste hors de la zone qui défile", racine.getChildAt(0).findViewWithTag<View>(PauseScreenView.TAG_EMERGENCY) != null)
    }
}
