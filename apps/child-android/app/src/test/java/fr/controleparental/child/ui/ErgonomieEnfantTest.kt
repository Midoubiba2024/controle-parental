package fr.controleparental.child.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.SosUi
import fr.controleparental.child.ui.mydata.AssentResult
import fr.controleparental.child.ui.mydata.AssentStage
import fr.controleparental.child.ui.mydata.AssentUi
import fr.controleparental.child.ui.mydata.NoticeDoc
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * LOT 24 — Ergonomie constatée en production le 10/12/2026 :
 *  - écran d'accord : une fois la réponse enregistrée, la confirmation, UN bouton principal
 *    « Retour à l'accueil » et « Changer ma réponse » en action secondaire — plus les deux
 *    gros boutons (une deuxième réponse par erreur n'est plus possible) ;
 *  - appui répété sur SOS : « Ton SOS est déjà lancé » se lit sur la carte SOS.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class ErgonomieEnfantTest {

    @get:Rule
    val compose = createComposeRule()

    private class Gestes : ChildActions {
        val faits = mutableListOf<String>()
        override fun sos() { faits += "sos" }
        override fun answerAssent(granted: Boolean) { faits += "réponse:$granted" }
        override fun changeAssent() { faits += "changer" }
        override fun keepAssent() { faits += "garder" }
        override fun closePage() { faits += "fermer" }
        override fun closePageToHome() { faits += "accueil" }
    }

    // Un seul setContent par test : les affichages suivants changent l'état affiché.
    private var affiche by mutableStateOf<Triple<ChildUiState, ChildActions, ChildTab>?>(null)

    private fun afficher(state: ChildUiState, gestes: ChildActions, tab: ChildTab = ChildTab.SHARED) {
        val premier = affiche == null
        affiche = Triple(state, gestes, tab)
        if (premier) {
            compose.setContent {
                ChildTheme {
                    var fraction by remember { mutableStateOf<Float?>(null) }
                    affiche?.let { (s, g, t) ->
                        ChildApp(s, g, t, onTab = {}, sosCardFraction = fraction, onSosCardVisible = { fraction = it })
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun accord(result: AssentResult?, changing: Boolean = false, busy: Boolean = false) =
        ComplianceFixtures.with(ScreenFixtures.state(), ComplianceFixtures.assent(young = true, result = result)).let { s ->
            s.copy(compliance = s.compliance.copy(assent = s.compliance.assent!!.copy(changing = changing, busy = busy)))
        }

    private fun combien(tag: String) = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().size

    private fun toucher(tag: String) = compose.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.OnClick)

    @Test
    fun `état de l'écran d'accord - logique pure`() {
        fun ui(result: AssentResult?, changing: Boolean = false, busy: Boolean = false) =
            AssentUi(NoticeDoc.CHILD6, teen = false, version = "v", needed = false, lastAnswer = null, pending = false,
                busy = busy, result = result, changing = changing)
        assertEquals(AssentStage.CHOOSE, ui(null).stage)
        assertEquals(AssentStage.SENDING, ui(null, busy = true).stage)
        AssentResult.entries.forEach { r -> assertEquals("réponse $r enregistrée", AssentStage.DONE, ui(r).stage) }
        assertEquals("« Changer ma réponse » : les choix reviennent", AssentStage.CHOOSE, ui(AssentResult.GRANTED, changing = true).stage)
        assertEquals(AssentStage.SENDING, ui(AssentResult.GRANTED, changing = true, busy = true).stage)
    }

    @Test
    fun `réponse enregistrée - confirmation et retour à l'accueil, plus les deux gros boutons`() {
        AssentResult.entries.forEach { r ->
            val gestes = Gestes()
            afficher(accord(r), gestes)
            assertEquals("$r : confirmation", 1, combien("accord-resultat"))
            assertEquals("$r : « J'ai compris, d'accord » retiré", 0, combien("accord-oui"))
            assertEquals("$r : « Je ne suis pas d'accord » retiré", 0, combien("accord-non"))
            assertEquals("$r : « Retour à l'accueil »", 1, combien("accord-retour-accueil"))
            assertEquals("$r : « Changer ma réponse »", 1, combien("accord-changer"))
            toucher("accord-retour-accueil")
            toucher("accord-changer")
            assertEquals(listOf("accueil", "changer"), gestes.faits)
        }
    }

    @Test
    fun `changer ma réponse - les deux choix reviennent, et l'on peut garder sa réponse`() {
        val gestes = Gestes()
        afficher(accord(AssentResult.REFUSED, changing = true), gestes)
        assertEquals(1, combien("accord-oui"))
        assertEquals(1, combien("accord-non"))
        assertEquals(0, combien("accord-retour-accueil"))
        assertEquals(0, combien("accord-resultat"))
        toucher("accord-oui")
        toucher("accord-garder")
        assertEquals(listOf("réponse:true", "garder"), gestes.faits)
    }

    @Test
    fun `avant toute réponse - les deux choix et « Décider plus tard »`() {
        afficher(accord(null), Gestes())
        assertEquals(1, combien("accord-oui"))
        assertEquals(1, combien("accord-non"))
        assertEquals(1, combien("accord-plus-tard"))
        assertEquals(0, combien("accord-retour-accueil"))
    }

    @Test
    fun `appui répété sur SOS - « déjà lancé » sur la carte, SOS toujours utilisable`() {
        val gestes = Gestes()
        afficher(ScreenFixtures.state().copy(sos = SosUi(alreadySent = true)), gestes, ChildTab.HOME)
        assertEquals(1, combien("sos-deja-lance"))
        toucher("sos-bouton")
        assertEquals("le bouton SOS reste actif (jamais bloqué)", listOf("sos"), gestes.faits)
        afficher(ScreenFixtures.state().copy(sos = SosUi()), Gestes(), ChildTab.HOME)
        assertEquals(0, combien("sos-deja-lance"))
    }

    @Test
    fun `numéro de version - « Version 295 » en bas de Réglages`() {
        val base = ScreenFixtures.state()
        afficher(base.copy(settings = base.settings.copy(versionCode = 295)), Gestes(), ChildTab.SETTINGS)
        // LOT 36 — « version-appli » est la ligne courte des quatre onglets (LigneVersionTest).
        val textes = compose.onAllNodesWithTag("version-appli-detail", useUnmergedTree = true).fetchSemanticsNodes()
            .flatMap { it.config.getOrNull(SemanticsProperties.Text).orEmpty().map { t -> t.text } }
        assertEquals(listOf("Version 295"), textes)
    }

    @Test
    fun `numéro de version - remonté au serveur avec chaque compte rendu de mise à jour`() {
        // La console compare ce numéro (app_update_status.version_code, 0062–0063) à la dernière
        // version publiée lue par le téléphone : « Appli enfant : v295 · à jour ».
        val src = java.io.File("src/main/java/fr/controleparental/child/update/AppUpdater.kt").readText()
        val report = src.substringAfter("private suspend fun report(").substringBefore("\n    }\n")
        org.junit.Assert.assertTrue(report.contains(".put(\"p_version_code\", BuildConfig.VERSION_CODE)"))
        org.junit.Assert.assertTrue(report.contains("app_update_report"))
    }

    @Test
    fun `réglage grisé - lien discret replié sous « Tout fonctionne », carte orange seulement s'il manque une autorisation nécessaire`() {
        afficher(ScreenFixtures.state(allPermissionsOk = true, restricted = true), Gestes(), ChildTab.SETTINGS)
        assertEquals("pas de carte orange sous la carte verte", 0, combien("reglage-grise-carte"))
        assertEquals("au plus un lien discret", 1, combien("reglage-grise-lien"))
        afficher(ScreenFixtures.state(allPermissionsOk = false, restricted = true), Gestes(), ChildTab.SETTINGS)
        assertEquals("autorisation nécessaire manquante : la carte orange", 1, combien("reglage-grise-carte"))
        assertEquals(0, combien("reglage-grise-lien"))
    }
}
