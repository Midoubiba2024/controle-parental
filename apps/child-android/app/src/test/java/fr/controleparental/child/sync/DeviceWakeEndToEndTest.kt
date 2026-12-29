package fr.controleparental.child.sync

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.service.SupervisionService
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.data.PushMessage

/**
 * Lot B1 — essai d'exécution bout en bout du réveil instantané :
 *   1. sans services Google Play, register() enregistre l'état Indisponible (NO_GOOGLE_PLAY_SERVICES) ;
 *   2. un échec d'enregistrement met à jour l'état « Indisponible » avec sa raison ;
 *   3. un point de terminaison validé passe l'état à « Actif » ;
 *   4. un signal push reçu par DeviceWakeService déclenche réellement SupervisionService.wakeNow
 *      (wakePending + démarrage du service) quand l'appareil est appairé, et reste sans effet avant appairage.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DeviceWakeEndToEndTest {

    @Before
    fun setUp() {
        SupervisionService.resetWakePendingForTest()
    }

    @After
    fun tearDown() {
        SupervisionService.resetWakePendingForTest()
    }

    @Test
    fun signalPushReveilleUnAppareilAppaireEtPasAvantAppairage() = runBlocking {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val ctx: Context = app
        val shadowApp = Shadows.shadowOf(app)
        val svc = Robolectric.buildService(DeviceWakeService::class.java).create().get()
        val msg = PushMessage("""{"w":1}""".toByteArray(Charsets.UTF_8), decrypted = true)

        // 1. Avant appairage : aucun réveil ni démarrage de service.
        SupervisionService.wakeEnrollmentCheck = { false }
        svc.onMessage(msg, "default")
        assertFalse("Un appareil non appairé ne doit pas être réveillé", SupervisionService.isWakePendingForTest())
        assertNull("Aucun service ne doit démarrer avant appairage", shadowApp.nextStartedService)

        // 2. Sans Google Play Services sur l'appareil : état Indisponible explicite.
        assertEquals(DeviceWakeClient.WakeStatus.Pending, DeviceWakeClient.status(ctx))
        DeviceWakeClient.registerWithVapid(ctx, "BTestVapidPublicKeyPourEssaiLotB1")
        assertEquals(
            DeviceWakeClient.WakeStatus.Unavailable(DeviceWakeClient.UnavailableReason.NO_GOOGLE_PLAY_SERVICES),
            DeviceWakeClient.status(ctx),
        )

        // 3. Échec réseau -> état Indisponible(NETWORK), puis enregistrement validé -> Actif.
        svc.onRegistrationFailed(FailedReason.NETWORK, "default")
        assertEquals(
            DeviceWakeClient.WakeStatus.Unavailable(DeviceWakeClient.UnavailableReason.NETWORK),
            DeviceWakeClient.status(ctx),
        )
        DeviceWakeClient.recordActive(ctx, "https://fcm.googleapis.com/fcm/send/exemple-lot-b1")
        assertEquals(DeviceWakeClient.WakeStatus.Active, DeviceWakeClient.status(ctx))

        // 4. Appareil appairé : un signal {"w":1} reçu par DeviceWakeService réveille et lance SupervisionService.
        SupervisionService.wakeEnrollmentCheck = { true }
        svc.onMessage(msg, "default")
        assertTrue("Le signal push reçu doit activer SupervisionService.wakePending", SupervisionService.isWakePendingForTest())
        val started = shadowApp.nextStartedService
        assertNotNull("Le réveil doit solliciter le démarrage de SupervisionService", started)
        assertEquals(SupervisionService::class.java.name, started?.component?.className)
    }
}
