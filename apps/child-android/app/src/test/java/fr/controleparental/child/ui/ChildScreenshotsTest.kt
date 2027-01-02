package fr.controleparental.child.ui

import android.content.res.Configuration
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.unit.Density
import androidx.compose.ui.viewinterop.AndroidView
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.R
import fr.controleparental.child.coran.AyaRef
import fr.controleparental.child.coran.ListeningStep
import fr.controleparental.child.coran.ListeningUi
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.enforce.BlockReason
import fr.controleparental.child.enforce.PauseScreenModel
import fr.controleparental.child.enforce.PauseScreenView
import fr.controleparental.child.enforce.RequestAction
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.SosUi
import fr.controleparental.child.ui.mydata.CallConsentUi
import fr.controleparental.child.ui.tabs.StylePage
import fr.controleparental.child.ui.theme.ChildStyle
import fr.controleparental.child.ui.tabs.CoranActions
import fr.controleparental.child.ui.tabs.CoranTab
import fr.controleparental.child.ui.tabs.CoranUi
import fr.controleparental.child.ui.theme.ChildTheme
import fr.controleparental.child.ui.theme.Look
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * LOT 16 — Captures d'écran de RÉFÉRENCE de l'interface enfant, sur JVM (Robolectric,
 * rendu natif, sans émulateur) : chaque onglet et état, en clair et en sombre, texte à
 * 100 % et 200 %, profils préado et jeune enfant, autorisations OK / à corriger, SOS,
 * écran de pause. Images : app/build/outputs/roborazzi/ (artefact de la CI).
 * Données fictives seulement ([ScreenFixtures]).
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w400dp-h860dp-xhdpi")
class ChildScreenshotsTest(private val scenario: Scenario) {

    /** [scrollTo] : repère amené à l'écran avant la capture (carte plus bas que l'écran). */
    class Scenario(
        val name: String, val dark: Boolean, val fontScale: Float, val content: @Composable () -> Unit, val scrollTo: String? = null,
        val showSources: Boolean = false,
    ) {
        override fun toString() = name
    }

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun capture() {
        compose.setContent {
            ChildTheme(darkTheme = scenario.dark) {
                val d = LocalDensity.current
                // Les ressources XML du logo doivent suivre la même nuit que le thème Compose.
                val context = LocalContext.current
                val themed = remember(context, scenario.dark) {
                    ContextThemeWrapper(context, context.theme).apply {
                        applyOverrideConfiguration(Configuration().apply {
                            uiMode = if (scenario.dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
                        })
                    }
                }
                CompositionLocalProvider(
                    LocalContext provides themed,
                    LocalConfiguration provides themed.resources.configuration,
                    LocalDensity provides Density(d.density, scenario.fontScale),
                ) {
                    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { scenario.content() }
                }
            }
        }
        compose.waitForIdle()
        if (scenario.showSources) {
            // En-tête, 114 sourates, puis sources et explication de la première écoute.
            compose.onNodeWithTag("coran-liste").performScrollToIndex(115)
        }
        scenario.scrollTo?.let { compose.onNodeWithTag(it).performScrollTo() }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/${scenario.name}.png")
    }

    companion object {

        private fun app(state: fr.controleparental.child.ui.model.ChildUiState, tab: ChildTab, look: Look = Look.AMANA): @Composable () -> Unit = {
            ChildApp(state = state, actions = ChildActions.NONE, tab = tab, onTab = {}, onSosCardVisible = {}, look = look)
        }

        /** Onglet « Coran » dans l'application entière ; [change] : ce que l'enfant a ouvert ou choisi. */
        private fun coran(change: CoranUi.() -> CoranUi = { this }): @Composable () -> Unit = {
            val ui = remember { CoranFixtures.ui().change() }
            ChildApp(
                ScreenFixtures.state(), ChildActions.NONE, ChildTab.CORAN, onTab = {}, onSosCardVisible = {},
                coran = { CoranTab(ui, CoranActions.NONE) },
            )
        }

        /** Ressources du démarrage et du lanceur Android, avec une cellule de 80 dp sous l'icône. */
        private fun identity(dark: Boolean): @Composable () -> Unit = {
            AndroidView(factory = { ctx ->
                val conf = Configuration(ctx.resources.configuration).apply {
                    uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
                        (if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO)
                }
                val themed = ctx.createConfigurationContext(conf)
                fun dp(n: Int) = (n * themed.resources.displayMetrics.density).toInt()
                LinearLayout(themed).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    setBackgroundColor(themed.getColor(R.color.ic_launcher_background))
                    addView(ImageView(themed).apply { setImageResource(R.drawable.ic_demarrage) }, dp(288), dp(288))
                    addView(ImageView(themed).apply { setImageResource(R.mipmap.ic_launcher) }, dp(56), dp(56))
                    addView(TextView(themed).apply {
                        text = themed.getString(R.string.app_name)
                        textSize = 12f
                        gravity = Gravity.CENTER
                        setTextColor(themed.getColor(R.color.amana_encre))
                        check(android.text.Layout.getDesiredWidth(text, paint) <= dp(80)) { "Nom trop large sous l’icône" }
                    }, dp(80), LinearLayout.LayoutParams.WRAP_CONTENT)
                }
            }, modifier = Modifier.fillMaxSize())
        }

        /** Écran de pause (vues classiques), avec la configuration voulue (sombre, taille du texte). */
        private fun pause(dark: Boolean, fontScale: Float, look: Look = Look.AMANA, young: Boolean = false): @Composable () -> Unit = {
            AndroidView(factory = { ctx ->
                val conf = Configuration(ctx.resources.configuration).apply {
                    this.fontScale = fontScale
                    uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
                        (if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO)
                }
                val themed = ctx.createConfigurationContext(conf)
                val view = PauseScreenView(themed, ChildStyle(look = look))
                val root = view.newRoot()
                view.populate(
                    root,
                    PauseScreenModel(
                        pkg = "fr.exemple.jeu", reason = BlockReason.LIMIT_GLOBAL, appLabel = "Jeu fictif",
                        untilMinuteOfDay = null, limitMinutes = 120, request = RequestAction.EXTRA_TIME_GLOBAL,
                        requestState = RequestState.NONE, graceMinutes = 5, young = young,
                    ),
                    notice = null, canCall = true,
                    actions = object : BlockOverlay.Actions {
                        override fun onRequest(model: PauseScreenModel) {}
                        override fun onGrace(model: PauseScreenModel) {}
                        override fun onHome(model: PauseScreenModel) {}
                        override fun onEmergency(model: PauseScreenModel) {}
                    },
                )
                root
            }, modifier = Modifier.fillMaxSize())
        }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun scenarios(): List<Array<Any>> {
            val preado = ScreenFixtures.state()
            val petite = ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD)
            val aCorriger = ScreenFixtures.state(allPermissionsOk = false, restricted = true)
            val ecrans = listOf(
                "accueil-preado" to app(preado, ChildTab.HOME),
                "accueil-jeune-enfant" to app(petite, ChildTab.HOME),
                "messages-preado" to app(preado, ChildTab.MESSAGES),
                "messages-jeune-enfant" to app(petite, ChildTab.MESSAGES),
                "regles" to app(preado, ChildTab.RULES),
                "coran-liste" to coran { copy(lastRead = AyaRef(36, 12)) },
                "coran-fatiha" to coran { copy(open = 1) },
                "coran-baqara" to coran { copy(open = 2) },
                "coran-lecture" to coran { copy(open = 1, selection = 2..4) },
                "coran-sens" to coran { copy(open = 112, selection = 2..2, showMeanings = true) },
                "coran-zoom" to coran { copy(open = 112, textSize = 60) },
                "coran-repeter" to coran { copy(open = 112, repeat = true, listening = ListeningUi(ListeningStep.YOUR_TURN, 112, 1)) },
                "partage-preado" to app(preado, ChildTab.SHARED),
                "partage-jeune-enfant" to app(petite, ChildTab.SHARED),
                "reglages-tout-fonctionne" to app(preado, ChildTab.SETTINGS),
                "reglages-a-corriger" to app(aCorriger, ChildTab.SETTINGS),
                "pause" to null,
            )
            val out = mutableListOf<Scenario>()
            for (look in Look.entries) for (young in listOf(false, true)) {
                val scale = if (young) 1f else 2f
                out += Scenario("pause-$look-${if (young) "6ans" else "12ans"}", !young, scale, pause(!young, scale, look, young))
            }
            for ((nom, contenu) in ecrans) {
                for (dark in listOf(false, true)) for (scale in listOf(1f, 2f)) {
                    val suffixe = "${if (dark) "sombre" else "clair"}-${(scale * 100).toInt()}"
                    out += Scenario("$nom-$suffixe", dark, scale, contenu ?: pause(dark, scale))
                }
            }
            for ((nom, heure) in listOf("matin" to 7, "jour" to 15, "coucher" to 18, "nuit" to 20)) {
                for ((age, state) in listOf("petite" to petite, "preado" to preado)) {
                    val today = state.today.copy(localTime = state.today.localTime.withHour(heure).withMinute(45))
                    for (dark in listOf(false, true)) for (scale in listOf(1f, 2f)) {
                        val suffix = "${if (dark) "sombre" else "clair"}-${(scale * 100).toInt()}"
                        out += Scenario("ciel-$nom-$age-$suffix", dark, scale, app(state.copy(today = today), ChildTab.HOME), "horizon")
                    }
                }
            }
            for ((age, state) in listOf("petite" to petite, "preado" to preado)) {
                for ((nom, restant) in listOf("pleine" to state.today.limitMinutes, "fermee" to 0, "inconnu" to null)) {
                    val today = state.today.copy(remainingMinutes = restant)
                    out += Scenario("fleur-$age-$nom", false, 1f, app(state.copy(today = today), ChildTab.HOME))
                }
                val unlimited = state.today.copy(limitMinutes = null, remainingMinutes = null)
                out += Scenario("fleur-$age-sans-limite", false, 1f, app(state.copy(today = unlimited), ChildTab.HOME))
            }
            for ((age, state) in listOf("petite" to petite, "preado" to preado)) {
                for (dark in listOf(false, true)) for (scale in listOf(1f, 2f)) {
                    val suffix = "${if (dark) "sombre" else "clair"}-${(scale * 100).toInt()}"
                    out += Scenario("cartes-$age-$suffix", dark, scale, app(state, ChildTab.HOME), "accueil-coran")
                }
            }
            // Lignes de règle et leur haut-parleur, à 6 ans et à 12 ans, à 100 % et 200 %.
            for ((age, state) in listOf("6ans" to petite, "12ans" to preado)) {
                for (scale in listOf(1f, 2f)) {
                    out += Scenario("regles-lignes-$age-${(scale * 100).toInt()}", false, scale, app(state, ChildTab.RULES), "regle-app-0")
                }
            }
            for (dark in listOf(false, true)) for (scale in listOf(1f, 2f)) {
                val suffix = "${if (dark) "sombre" else "clair"}-${(scale * 100).toInt()}"
                val page: @Composable () -> Unit = { StylePage(ChildStyle(), {}, {}) }
                out += Scenario("mon-style-$suffix", dark, scale, page)
                out += Scenario("mon-style-texte-$suffix", dark, scale, page, "texte-grand")
            }
            out += Scenario("coran-confidentialite-clair-100", false, 1f, coran(), showSources = true)
            out += Scenario("coran-confidentialite-sombre-200", true, 2f, coran(), showSources = true)
            // Les deux accueils Amana figurent déjà dans la série de référence.
            for (look in Look.entries) for (profile in AgeProfile.entries) {
                if (look == Look.AMANA && profile in listOf(AgeProfile.PRETEEN, AgeProfile.YOUNG_CHILD)) continue
                val home = app(ScreenFixtures.state(profile = profile), ChildTab.HOME, look)
                for (dark in listOf(false, true)) for (scale in listOf(1f, 2f)) {
                    val suffix = "${if (dark) "sombre" else "clair"}-${(scale * 100).toInt()}"
                    out += Scenario("accueil-${look.name.lowercase()}-${profile.name.lowercase()}-$suffix", dark, scale, home)
                }
            }
            out += Scenario("amana-demarrage-clair", false, 1f, identity(false))
            out += Scenario("amana-demarrage-sombre", true, 1f, identity(true))
            // États du SOS (clair, 100 %).
            out += Scenario("accueil-sos-envoye-clair-100", false, 1f, app(ScreenFixtures.state(sos = ScreenFixtures.sosEnvoye), ChildTab.HOME))
            out += Scenario("accueil-sos-echec-clair-100", false, 1f, app(ScreenFixtures.state(sos = ScreenFixtures.sosEchoue), ChildTab.HOME))
            out += Scenario(
                "accueil-jeune-enfant-sos-envoye-clair-100", false, 1f,
                app(ScreenFixtures.state(profile = AgeProfile.YOUNG_CHILD, sos = ScreenFixtures.sosEnvoye), ChildTab.HOME),
            )
            // LOT 21 — Tes droits : écran d'accord (jeune enfant / préado, réponse enregistrée),
            // « Mon journal », « Mes demandes », carte « Tes droits » de « Mes données ».
            val c = ComplianceFixtures
            out += Scenario("accord-jeune-enfant-clair-100", false, 1f, app(c.with(petite, c.assent(young = true)), ChildTab.HOME))
            out += Scenario("accord-preado-clair-200", false, 2f, app(c.with(preado, c.assent(young = false)), ChildTab.SHARED))
            out += Scenario(
                "accord-enregistre-sombre-100", true, 1f,
                app(c.with(preado, c.assent(young = false, result = fr.controleparental.child.ui.mydata.AssentResult.REFUSED)), ChildTab.SHARED),
            )
            out += Scenario("mon-journal-clair-100", false, 1f, app(c.with(preado, c.journalPage), ChildTab.SHARED))
            out += Scenario("mon-journal-sombre-200", true, 2f, app(c.with(preado, c.journalPage), ChildTab.SHARED))
            out += Scenario("mes-demandes-sombre-200", true, 2f, app(c.with(preado, c.requestsPage), ChildTab.SHARED))
            out += Scenario("mes-demandes-clair-100", false, 1f, app(c.with(preado, c.requestsPage), ChildTab.SHARED))
            out += Scenario("partage-tes-droits-clair-100", false, 1f, app(c.with(preado, c.rights), ChildTab.SHARED))
            // LOT 38 — appels : écran d'accord dans ses états, et interrupteur de « Réglages ».
            val partage = CallConsentUi(on = true, state = CallConsentUi.State.SHARED, dateMs = ScreenFixtures.NOW)
            for ((nom, appels) in listOf(
                "demande" to CallConsentUi(asked = true),
                "refuse" to CallConsentUi(answered = false),
                "autorisation" to CallConsentUi(on = true, state = CallConsentUi.State.NO_PERMISSION, answered = true),
                "partage" to partage,
            )) {
                out += Scenario("appels-$nom-clair-100", false, 1f, app(c.with(preado, c.calls(appels)), ChildTab.SHARED))
                out += Scenario("appels-$nom-sombre-200", true, 2f, app(c.with(preado, c.calls(appels)), ChildTab.SHARED))
            }
            out += Scenario("reglages-appels-demande-clair-100", false, 1f, app(ScreenFixtures.state(calls = CallConsentUi(asked = true)), ChildTab.SETTINGS))
            out += Scenario("reglages-appels-partage-sombre-100", true, 1f, app(ScreenFixtures.state(calls = partage), ChildTab.SETTINGS))
            // LOT 36 — bouton de pause de l'analyse : envoi en cours, échec, pause active.
            val pause = "pause-bouton"
            out += Scenario("partage-pause-envoi-clair-100", false, 1f, app(ScreenFixtures.pause(active = false, busy = true), ChildTab.SHARED), pause)
            out += Scenario("partage-pause-active-sombre-100", true, 1f, app(ScreenFixtures.pause(active = true), ChildTab.SHARED), pause)
            val echec = ScreenFixtures.pause(active = true, failure = R.string.safety_resume_failed)
            out += Scenario("partage-pause-echec-clair-100", false, 1f, app(echec, ChildTab.SHARED), pause)
            out += Scenario("partage-pause-echec-sombre-200", true, 2f, app(echec, ChildTab.SHARED), pause)
            // LOT 36 — SOS en cours d'envoi : « Envoi… » à la place de « SOS », sans toucher au 112.
            val envoi = ScreenFixtures.state(sos = SosUi(busy = true))
            out += Scenario("accueil-sos-envoi-clair-100", false, 1f, app(envoi, ChildTab.HOME))
            out += Scenario("accueil-sos-envoi-clair-200", false, 2f, app(envoi, ChildTab.HOME))
            return out.map { arrayOf<Any>(it) }
        }
    }
}
