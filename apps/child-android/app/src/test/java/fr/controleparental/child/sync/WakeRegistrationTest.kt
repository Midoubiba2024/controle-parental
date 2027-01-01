package fr.controleparental.child.sync

import android.content.Context
import android.os.Looper
import androidx.compose.runtime.snapshots.Snapshot
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.sync.DeviceWakeClient.UnavailableReason
import fr.controleparental.child.sync.DeviceWakeClient.WakeStatus
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@LooperMode(LooperMode.Mode.PAUSED)
class WakeRegistrationTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>()
        .getSharedPreferences("reveil_fictif", Context.MODE_PRIVATE)
    private var now = 1_800_000_000_000L
    private var retries = 0
    private val wake by lazy { WakeRegistration(prefs, { now }) { retries++ } }

    /**
     * Plantage vu sur le téléphone virtuel Android 16, juste après l'appairage : le service
     * créait l'inscription pendant que l'écran se dessinait, et la lecture arrêtait l'application.
     */
    @Test
    fun inscriptionCreeeParLeServicePendantQueLEcranSeDessine() {
        val dessin = Snapshot.takeMutableSnapshot()
        try {
            val created = wake
            dessin.enter {
                assertEquals(WakeStatus.Pending, created.status())
                assertEquals(WakeStatus.Pending, created.statuses.value)
            }
            created.fail(UnavailableReason.NETWORK)
            dessin.enter { assertEquals(WakeStatus.Unavailable(UnavailableReason.NETWORK), created.statuses.value) }
        } finally {
            dessin.dispose()
        }
    }

    private fun advance(ms: Long) {
        now += ms
        shadowOf(Looper.getMainLooper()).idleFor(ms, TimeUnit.MILLISECONDS)
    }

    private fun request() {
        assertTrue(wake.begin())
        wake.waitFor(UnavailableReason.GOOGLE_TIMEOUT)
    }

    @Test
    fun silenceDeGooglePuisRepriseSansNouvelleOuverture() {
        request()
        advance(59_999)
        assertEquals(WakeStatus.Pending, wake.status())
        assertFalse(wake.begin())
        advance(1)
        assertEquals(WakeStatus.Unavailable(UnavailableReason.GOOGLE_TIMEOUT), wake.status())
        advance(900_000 - 1)
        assertFalse(wake.begin())
        assertEquals(0, retries)
        advance(1)
        assertEquals(1, retries)
        assertTrue(wake.begin())
    }

    @Test
    fun echecSignaleConserveSonMotifEtEspaceLesDemandes() {
        for (minutes in listOf(15, 60, 360, 360)) {
            request()
            wake.fail(UnavailableReason.NETWORK)
            advance(minutes * 60_000L - 1)
            assertEquals(WakeStatus.Unavailable(UnavailableReason.NETWORK), wake.status())
            assertFalse(wake.begin())
            advance(1)
        }
        assertEquals(4, retries)
    }

    @Test
    fun succesAnnuleLeMinuteurEtLesDoublons() {
        request()
        wake.active("https://exemple.invalid/reveil")
        assertFalse(wake.begin())
        advance(3_600_000)
        assertEquals(WakeStatus.Active, wake.status())
        assertEquals(0, retries)
    }

    @Test
    fun pannePendantLaRelectureDeLaCleConserveUneInscriptionActive() {
        wake.active("https://exemple.invalid/reveil")
        advance(900_000)
        assertTrue(wake.begin())
        wake.keyRequestFailed()
        assertEquals(WakeStatus.Active, wake.status())
        assertFalse(wake.begin())
    }

    @Test
    fun succesTardifAccepteEtCompteurReinitialise() {
        request()
        advance(60_000)
        assertTrue(wake.status() is WakeStatus.Unavailable)
        wake.waitFor(UnavailableReason.NETWORK)
        wake.active("https://exemple.invalid/tardif")
        advance(900_000)
        assertEquals(WakeStatus.Active, wake.status())
        assertEquals(0, retries)
        request()
        wake.fail(UnavailableReason.INTERNAL_ERROR)
        advance(900_000)
        assertEquals(1, retries)
    }

    @Test
    fun miseAJourDepuisLaVersion588SansEcheanceEtAppelsConcurrents() {
        // La v588 laisse les préférences vides en l'absence de rappel.
        assertEquals(WakeStatus.Pending, wake.status())
        assertTrue(wake.begin())
        repeat(10) { assertFalse(wake.begin()) }
        wake.waitFor(UnavailableReason.GOOGLE_TIMEOUT)
        repeat(10) { assertFalse(wake.begin()) }
        wake.clear()
        advance(3_600_000)
        assertEquals(0, retries)
    }

    @Test
    fun apresArretDuProcessusLeDelaiNeRepartPasDeZero() {
        request()
        now += 80_000
        val restored = WakeRegistration(prefs, { now }) {}
        assertEquals(WakeStatus.Unavailable(UnavailableReason.GOOGLE_TIMEOUT), restored.status())
        assertFalse(restored.begin())
        now += 880_000
        assertTrue(restored.begin())
    }

    @Test
    fun uneReponseGoogleSuivieDuSilenceDuServeurNeMetPasGoogleEnCause() {
        request()
        advance(50_000)
        wake.waitFor(UnavailableReason.NETWORK)
        advance(10_000)
        assertEquals(WakeStatus.Pending, wake.status())
        advance(50_000)
        assertEquals(WakeStatus.Unavailable(UnavailableReason.NETWORK), wake.status())
    }
}
