package fr.controleparental.child.ui

import android.content.Context
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import fr.controleparental.child.R
import fr.controleparental.child.data.CoffreDEssai
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.location.SosExtras
import fr.controleparental.child.location.SosExtrasSender
import fr.controleparental.child.location.SosExtrasStore
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.theme.ChildTheme
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "fr-rFR-w320dp-h640dp-xhdpi")
class SosReassuranceTest {
    @get:Rule val compose = createComposeRule()
    private val contexte get() = ApplicationProvider.getApplicationContext<Context>()
    private val phrase = "C'était une erreur, tout va bien"

    @Test fun deuxAppuisUnMessageParSosEtSaisieLibreIndependante() {
        CoffreDEssai.installer()
        val file = SosExtrasStore(contexte)
        fun notes() = file.notes(System.currentTimeMillis())
        var sos by mutableStateOf(ScreenFixtures.sosAvecComplements)
        compose.setContent {
            ChildTheme {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    ChildApp(ScreenFixtures.state(sos = sos), ChildActions.NONE, ChildTab.HOME, onTab = {}, onSosCardVisible = {})
                }
            }
        }
        fun ouvrir() = compose.onNodeWithText(contexte.getString(R.string.sos_extras_add_message)).performScrollTo().performClick()
        ouvrir()
        val bouton = compose.onNodeWithTag("sos-rassurer")
        bouton.performScrollTo().assertIsDisplayed()
        val n = bouton.fetchSemanticsNode()
        assertTrue(n.boundsInRoot.height >= n.size.height - 1f && n.boundsInRoot.width >= n.size.width - 1f)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/sos-rassurer-320dp-200.png")
        bouton.performClick().performClick()
        val message = notes().single()
        assertEquals(phrase, message.text)
        assertNull(message.quick)
        assertTrue(message.presetText)
        assertEquals(SosExtras.State.PENDING, message.state)
        compose.onNodeWithTag("sos-rapide-deja").assertExists()
        compose.onNodeWithText(contexte.getString(R.string.sos_quick_feedback_pending, phrase)).assertExists()
        for ((etat, retour) in listOf(
            SosExtras.State.SENT to R.string.sos_quick_feedback_sent,
            SosExtras.State.REFUSED to R.string.sos_quick_feedback_refused,
        )) {
            file.setState(message.id, etat, System.currentTimeMillis())
            compose.mainClock.advanceTimeBy(5_100)
            compose.onNodeWithText(contexte.getString(retour, phrase)).assertExists()
        }
        compose.onNode(hasSetTextAction()).performScrollTo().performTextInput(phrase)
        compose.onNodeWithText(contexte.getString(R.string.sos_extras_send)).performScrollTo().performClick()
        assertEquals(listOf(phrase, phrase), notes().map { it.text })
        assertFalse(notes().last().presetText)
        sos = sos.copy(extrasSosId = "autre-sos-lea")
        compose.waitForIdle()
        ouvrir()
        bouton.performScrollTo().performClick()
        assertEquals("autre-sos-lea", notes().single { it.sosId != message.sosId }.sosId)
        assertEquals(3, notes().size)
    }

    @Test fun seuleLaNotePartEtLeSosResteOuvert() {
        CoffreDEssai.installer()
        val magasin = SupervisionStore(contexte)
        magasin.completeEnrollment(SupervisionStore.Enrollment(
            deviceId = "telephone-lea", familyId = "famille-durand", childId = "enfant-lea", mode = "standard",
            accessToken = "jeton-essai", refreshToken = "renouvellement-essai",
        ))
        val local = SupervisionStore.LocalSos("sos-lea", 1, 1000)
        magasin.localSos = local
        val file = SosExtrasStore(contexte)
        val now = System.currentTimeMillis()
        val note = SosExtras.Note("note-lea", local.id, null, phrase, now, presetText = true)
        file.markConfirmed(local.id)
        file.add(note)
        val recues = mutableListOf<Pair<String, JSONObject>>()
        val http = OkHttpClient.Builder().addInterceptor { chaine ->
            val r = chaine.request()
            recues += r.url.encodedPath.substringAfterLast('/') to JSONObject(Buffer().also { r.body!!.writeTo(it) }.readUtf8())
            Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(200).message("essai")
                .body("""{"id":"note-lea"}""".toResponseBody()).build()
        }.build()
        runBlocking { assertFalse(SosExtrasSender(contexte).flush(SupabaseClient(magasin, http))) }
        val (rpc, args) = recues.single()
        assertEquals("sos_add_note", rpc)
        assertTrue(args.has("p_quick") && args.isNull("p_quick"))
        assertEquals(phrase, args.getString("p_body"))
        assertEquals(local.id, args.getString("p_sos"))
        assertEquals(local, SupervisionStore(contexte).localSos)
        val notes = file.notes(now)
        assertEquals(note.copy(state = SosExtras.State.SENT), notes.single())
        assertEquals(notes.single(), SosExtras.recentPreset(notes, local.id, phrase, now + SosExtras.QUICK_REPEAT_MS - 1))
        assertNull(SosExtras.recentPreset(notes, local.id, phrase, now + SosExtras.QUICK_REPEAT_MS))
        assertNull(SosExtras.recentPreset(listOf(note.copy(presetText = false)), local.id, phrase, now))
    }
}
