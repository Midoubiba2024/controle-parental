package fr.controleparental.child.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.R
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.enforce.BlockReason
import fr.controleparental.child.enforce.Decision
import fr.controleparental.child.enforce.TodayStatus
import fr.controleparental.child.enforce.RuleSet
import fr.controleparental.child.ui.model.TodaySummary
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.theme.ChildTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w360dp-h800dp-xhdpi")
class ReglesClairesTest {
    @get:Rule val compose = createComposeRule()
    private val context get() = RuntimeEnvironment.getApplication()
    private val jeu = TodayStatus.App("fr.exemple.jeu", "Jeu fictif", true)
    private val ages = listOf(AgeProfile.YOUNG_CHILD, AgeProfile.PRETEEN)

    @Test fun hautParleurDuJourEtParRegle() {
        var age by mutableStateOf(ages.first())
        compose.setContent {
            ChildTheme { ChildApp(ScreenFixtures.state(profile = age), ChildActions.NONE, ChildTab.RULES,
                onTab = {}, onSosCardVisible = {}) }
        }
        for (profile in ages) {
            age = profile
            compose.onNodeWithTag("regles-jour").assertExists()
            compose.onNodeWithTag("regle-time-0").assertExists()
            compose.onNodeWithTag("regle-app-0").assertExists()
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/lecture-regles-$profile.png")
        }
        compose.onNodeWithTag("regles-jour").performClick()
        compose.waitForIdle()
        org.junit.Assert.assertEquals("rules:today", fr.controleparental.child.attention.MessageReader.state.value.key)
    }

    @Test
    @Config(qualifiers = "fr-rFR-w320dp-h800dp-xhdpi")
    fun petitHautParleurADroiteDeLaLigneSansRienCouper() {
        var age by mutableStateOf(ages.first())
        compose.setContent {
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, 2f)) {
                ChildTheme { ChildApp(ScreenFixtures.state(profile = age), ChildActions.NONE, ChildTab.RULES,
                    onTab = {}, onSosCardVisible = {}) }
            }
        }
        for (profile in ages) {
            age = profile
            val rules = ScreenFixtures.state(profile = profile).rules
            val lignes = rules.screenTime.mapIndexed { i, r -> "time-$i" to r } +
                rules.schedules.mapIndexed { i, r -> "schedule-$i" to r } +
                rules.apps.mapIndexed { i, r -> "app-$i" to r } +
                rules.alwaysAllowed.mapIndexed { i, r -> "always-$i" to r }
            // Plus un seul gros bouton « Écouter » sous les lignes.
            compose.onNodeWithText(context.getString(R.string.message_listen)).assertDoesNotExist()
            compose.onNodeWithText(context.getString(R.string.rules_listen_today)).assertExists()
            for ((id, row) in lignes) {
                val bouton = compose.onNodeWithTag("regle-$id").performScrollTo()
                val nom = row.label.resolve(context) + ", " + row.value.resolve(context)
                bouton.assertContentDescriptionEquals(context.getString(R.string.rules_listen_line, nom))
                bouton.assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp)
                val zone = bouton.fetchSemanticsNode().boundsInRoot
                org.junit.Assert.assertTrue("$id dépasse de l’écran", zone.right <= compose.onRoot().fetchSemanticsNode().boundsInRoot.right)
            }
            // Le libellé et la valeur restent à gauche du haut-parleur, entiers.
            val premiere = rules.screenTime.first()
            val bouton = compose.onNodeWithTag("regle-time-0").performScrollTo().fetchSemanticsNode().boundsInRoot
            for (texte in listOf(premiere.label.resolve(context), premiere.value.resolve(context))) {
                val noeud = compose.onAllNodesWithText(texte, useUnmergedTree = true).onFirst().fetchSemanticsNode()
                org.junit.Assert.assertTrue("« $texte » recouvert", noeud.boundsInRoot.right <= bouton.left)
                val mesures = mutableListOf<TextLayoutResult>()
                noeud.config[SemanticsActions.GetTextLayoutResult].action!!.invoke(mesures)
                // Toutes les lignes tiennent dans le cadre du texte, sans mot coupé en deux.
                val mesure = mesures.single()
                for (l in 0 until mesure.lineCount) {
                    org.junit.Assert.assertTrue("« $texte » coupé à droite", mesure.getLineRight(l) <= noeud.size.width + 1f)
                    if (l > 0) {
                        val debut = mesure.getLineStart(l)
                        org.junit.Assert.assertFalse("« $texte » : mot coupé", texte[debut - 1].isLetter() && texte[debut].isLetter())
                    }
                }
                org.junit.Assert.assertTrue("« $texte » coupé en bas",
                    mesure.getLineBottom(mesure.lineCount - 1) <= noeud.size.height + 1f)
            }
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/haut-parleur-320-200-$profile.png")
        }
        // Pendant la lecture, le même petit bouton propose de l'arrêter.
        compose.onNodeWithTag("regle-time-0").performScrollTo().performClick()
        compose.waitForIdle()
        val lecture = fr.controleparental.child.attention.MessageReader.state.value
        org.junit.Assert.assertEquals("rules:time-0", lecture.key)
        compose.onNodeWithTag("regle-time-0").assertContentDescriptionEquals(
            context.getString(fr.controleparental.child.attention.MessageReader.labelRes(lecture.phase)))
    }

    @Test fun finirNeChangeNiLeTempsNiLesSecours() {
        var age by mutableStateOf(ages.first())
        var tab by mutableStateOf(ChildTab.HOME)
        compose.setContent {
            ChildTheme { ChildApp(ScreenFixtures.state(profile = age), ChildActions.NONE, tab,
                onTab = {}, onSosCardVisible = {}) }
        }
        for (profile in ages) {
            age = profile
            tab = ChildTab.HOME
            val bar = compose.onNodeWithTag("barre-secours", useUnmergedTree = true)
            val bounds = bar.fetchSemanticsNode().boundsInRoot
            compose.onNodeWithTag("fini").performScrollTo().performClick()
            compose.onNodeWithTag("bravo").performScrollTo()
            org.junit.Assert.assertEquals(bounds, bar.fetchSemanticsNode().boundsInRoot)
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/fini-$profile.png")
            tab = ChildTab.RULES
            compose.waitForIdle()
        }
    }

    @Test fun felicitationEteinteParLeParentNiBoutonNiMessage() {
        val zone = java.time.ZoneId.of("Europe/Paris")
        val heure = java.time.LocalDate.of(2026, 12, 8).atTime(18, 0).atZone(zone).toInstant().toEpochMilli()
        fun regles(allumee: Boolean) = ScreenFixtures.rules.copy(
            policy = ScreenFixtures.rules.policy!!.copy(finishPraise = allumee))
        var age by mutableStateOf(ages.first())
        var allumee by mutableStateOf(true)
        compose.setContent {
            val base = ScreenFixtures.state(profile = age)
            val recu = TodaySummary.of(regles(allumee), null, heure, zone)
            val today = base.today.copy(finishPraise = recu.finishPraise)
            ChildTheme { ChildApp(base.copy(today = today), ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) }
        }
        for (profile in ages) {
            age = profile
            allumee = true
            compose.onNodeWithTag("fini").performScrollTo().performClick()
            compose.onNodeWithTag("bravo").assertExists()
            allumee = false
            compose.onNodeWithTag("bravo").assertDoesNotExist()
            compose.onNodeWithTag("fini").assertDoesNotExist()
        }
    }

    @Test fun bravoResteAfficheEntreDeuxPublicationsAMinuteChangee() {
        val zone = java.time.ZoneId.of("Europe/Paris")
        val jour = java.time.LocalDate.of(2026, 12, 8).atStartOfDay(zone).toInstant().toEpochMilli()
        val heure = jour + 18 * 3_600_000L
        val base = ScreenFixtures.state()
        val play = TodayStatus.Play(jeu, Decision.ALLOW.copy(remainingMs = 600_000L))
        fun accueil(ecran: Long, moteur: Long) = base.copy(today = TodaySummary.of(
            RuleSet.EMPTY.copy(), TodayStatus.Snapshot(0, 60, moteur, jour, play = play), ecran, zone))
        var state by mutableStateOf(accueil(heure - 20_000, heure - 14_000))
        compose.setContent {
            ChildTheme { ChildApp(state, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) }
        }
        compose.onNodeWithTag("fini").performScrollTo().performClick()
        compose.onNodeWithTag("bravo").assertExists()
        for (moteur in listOf(heure - 14_000, heure + 1_000)) {
            state = accueil(heure, moteur)
            compose.onNodeWithTag("bravo").assertExists()
            compose.onNodeWithText(context.getString(R.string.play_unknown)).assertDoesNotExist()
        }
    }

    @Test fun heureEtLieuNeutresAuxDeuxAges() {
        var elsewhere by mutableStateOf(false)
        var age by mutableStateOf(ages.first())
        compose.setContent {
            val base = ScreenFixtures.state(profile = age)
            val arrival = fr.controleparental.child.ui.model.ExpectedArrival("Maison", 1020, 127, showParisTime = elsewhere)
            val state = base.copy(today = base.today.copy(arrivals = listOf(arrival)))
            ChildTheme { ChildApp(state, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) }
        }
        for (profile in ages) {
            age = profile
            compose.onNodeWithTag("arrivee").performScrollTo()
            compose.onNodeWithText("On t’attend à 17 h", useUnmergedTree = true).assertExists()
            val paris = context.getString(R.string.arrival_zone, "Maison")
            compose.onNodeWithText("Maison", useUnmergedTree = true).assertExists()
            compose.onNodeWithText(paris, useUnmergedTree = true).assertDoesNotExist()
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/arrivee-$profile.png")
            elsewhere = true
            compose.onNodeWithText(paris, useUnmergedTree = true).assertExists()
            elsewhere = false
        }
    }

    @Test fun noteSousLaRegleEtDansLaLecture() {
        var age by mutableStateOf(ages.first())
        compose.setContent {
            ChildTheme { ChildApp(ScreenFixtures.state(profile = age), ChildActions.NONE, ChildTab.RULES,
                onTab = {}, onSosCardVisible = {}) }
        }
        val note = "Après le repas, jusqu’à dimanche."
        for (profile in ages) {
            age = profile
            compose.onNodeWithText(note, substring = true).performScrollTo()
            val reading = ScreenFixtures.state(profile = profile).rules.reading
            org.junit.Assert.assertTrue(reading.any { it.resolve(context).contains(note) })
            compose.onRoot().captureRoboImage("build/outputs/roborazzi/note-$profile.png")
        }
    }

    @Test fun sansJeuLeChoixEstProposePuisLeVerdictEstAttendu() {
        val app = TodayStatus.App("fr.exemple.dessin", "Dessin", false)
        val base = ScreenFixtures.state()
        var state by mutableStateOf(base.copy(today = base.today.copy(apps = listOf(app), needsChoice = true)))
        compose.setContent {
            ChildTheme { ChildApp(state, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) }
        }
        compose.onNodeWithText(context.getString(R.string.play_pick_first)).assertExists()
        compose.onNodeWithText(context.getString(R.string.play_unknown)).assertDoesNotExist()
        compose.onNodeWithText(context.getString(R.string.play_choose)).performScrollTo().performClick()
        compose.onNodeWithText(app.label).performScrollTo().performClick()
        compose.onNodeWithText(context.getString(R.string.play_unknown)).assertExists()
        state = state.copy(today = state.today.copy(needsChoice = false, play = TodayStatus.Play(app, Decision.ALLOW)))
        compose.onNodeWithText(context.getString(R.string.play_yes, app.label)).assertExists()
    }

    @Test fun jouerSelonLeMoteur() {
        var state by mutableStateOf(ScreenFixtures.state())
        compose.setContent {
            ChildTheme { ChildApp(state, ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {}) }
        }
        compose.onNodeWithText(context.getString(R.string.play_unknown)).assertExists()
        for (age in ages) {
            for (reason in listOf(BlockReason.ALLOWED, BlockReason.LIMIT_GLOBAL, BlockReason.PAUSED,
                    BlockReason.BLOCK_APP, BlockReason.SCHEDULE_DOWNTIME)) {
                val end = 420.takeIf { reason == BlockReason.SCHEDULE_DOWNTIME }
                val d = Decision(reason != BlockReason.ALLOWED, reason, untilMinuteOfDay = end)
                val base = ScreenFixtures.state(profile = age)
                state = base.copy(today = base.today.copy(play = TodayStatus.Play(jeu, d)))
                compose.onNodeWithText(context.getString(if (d.blocked) R.string.play_no else R.string.play_yes, jeu.label)).assertExists()
                if (d.blocked) compose.onNodeWithText(context.getString(BlockOverlay.messageRes(reason))).assertExists()
                if (end != null) {
                    compose.onNodeWithText(context.getString(R.string.block_until, UiText.TimeOfDay(end).resolve(context))).assertExists()
                    compose.onNodeWithTag("jouer").performScrollTo()
                    compose.onRoot().captureRoboImage("build/outputs/roborazzi/jouer-$age.png")
                }
            }
        }
    }
}
