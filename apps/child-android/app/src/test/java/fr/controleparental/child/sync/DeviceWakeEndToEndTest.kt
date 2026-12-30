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
 * Lot B1 — essais d'exécution du réveil instantané :
 *   1. sans services Google Play, registerWithVapid() enregistre Indisponible(NO_GOOGLE_PLAY_SERVICES) ;
 *   2. le distributeur FCM embarqué est choisi EN PREMIER même si un distributeur tiers est déjà mémorisé ;
 *   3. un refus d'adresse par le serveur (4xx) est distingué d'une panne réseau (ENDPOINT_REJECTED vs NETWORK) ;
 *   4. un signal push reçu par DeviceWakeService prend un PARTIAL_WAKE_LOCK, réveille SupervisionService,
 *      puis le verrou est libéré à la fin du cycle réseau — y compris en cas d'erreur ;
 *   5. avant appairage, aucun réveil ni WakeLock n'est pris.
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
    fun distributeurEmbarquePrioritaireEtErreurServeurDistinguee() {
        val chosen = DeviceWakeClient.chooseDistributor(
            appPackage = "fr.controleparental.child",
            distributors = listOf("io.heckel.ntfy", "fr.controleparental.child"),
            existing = "io.heckel.ntfy",
            gmsAvailable = true,
        )
        assertEquals(
            "Le distributeur FCM embarqué doit passer avant un distributeur externe mémorisé",
            "fr.controleparental.child",
            chosen,
        )

        val fallback = DeviceWakeClient.chooseDistributor(
            appPackage = "fr.controleparental.child",
            distributors = listOf("io.heckel.ntfy", "fr.controleparental.child"),
            existing = "io.heckel.ntfy",
            gmsAvailable = false,
        )
        assertEquals("Sans GMS, repli sur le distributeur externe", "io.heckel.ntfy", fallback)

        assertEquals(
            DeviceWakeClient.UnavailableReason.ENDPOINT_REJECTED,
            DeviceWakeClient.classifyRegisterError("http_400:endpoint_not_allowed"),
        )
        assertEquals(
            DeviceWakeClient.UnavailableReason.ENDPOINT_REJECTED,
            DeviceWakeClient.classifyRegisterError("http_422"),
        )
        assertEquals(
            DeviceWakeClient.UnavailableReason.NETWORK,
            DeviceWakeClient.classifyRegisterError("http_0"),
        )
        assertEquals(
            DeviceWakeClient.UnavailableReason.NETWORK,
            DeviceWakeClient.classifyRegisterError("http_503"),
        )
    }

    @Test
    fun signalPushPrendEtLibereWakeLockSuccesEtErreur() = runBlocking {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val ctx: Context = app
        val shadowApp = Shadows.shadowOf(app)
        val svc = Robolectric.buildService(DeviceWakeService::class.java).create().get()
        val msg = PushMessage("""{"w":1}""".toByteArray(Charsets.UTF_8), decrypted = true)

        // 1. Avant appairage : aucun réveil, aucun WakeLock, aucun démarrage de service.
        SupervisionService.wakeEnrollmentCheck = { false }
        svc.onMessage(msg, "default")
        assertFalse("Un appareil non appairé ne doit pas être réveillé", SupervisionService.isWakePendingForTest())
        assertFalse("Aucun WakeLock avant appairage", SupervisionService.isWakeLockHeldForTest())
        assertNull("Aucun service ne doit démarrer avant appairage", shadowApp.nextStartedService)

        // 2. Sans Google Play Services sur l'appareil : état Indisponible explicite.
        assertEquals(DeviceWakeClient.WakeStatus.Pending, DeviceWakeClient.status(ctx))
        DeviceWakeClient.registerWithVapid(ctx, "BTestVapidPublicKeyPourEssaiLotB1")
        assertEquals(
            DeviceWakeClient.WakeStatus.Unavailable(DeviceWakeClient.UnavailableReason.NO_GOOGLE_PLAY_SERVICES),
            DeviceWakeClient.status(ctx),
        )

        // 3. Échec réseau -> Indisponible(NETWORK), puis enregistrement validé -> Actif.
        svc.onRegistrationFailed(FailedReason.NETWORK, "default")
        assertEquals(
            DeviceWakeClient.WakeStatus.Unavailable(DeviceWakeClient.UnavailableReason.NETWORK),
            DeviceWakeClient.status(ctx),
        )
        DeviceWakeClient.recordActive(ctx, "https://fcm.googleapis.com/fcm/send/exemple-lot-b1")
        assertEquals(DeviceWakeClient.WakeStatus.Active, DeviceWakeClient.status(ctx))

        // 4. Appareil appairé : signal push -> WakeLock pris + service démarré, puis libéré après la relève.
        SupervisionService.wakeEnrollmentCheck = { true }
        svc.onMessage(msg, "default")
        assertTrue("Le signal push reçu doit activer SupervisionService.wakePending", SupervisionService.isWakePendingForTest())
        assertTrue("Le signal push doit prendre un PARTIAL_WAKE_LOCK", SupervisionService.isWakeLockHeldForTest())
        val started = shadowApp.nextStartedService
        assertNotNull("Le réveil doit solliciter le démarrage de SupervisionService", started)
        assertEquals(SupervisionService::class.java.name, started?.component?.className)

        SupervisionService.runWithWakeLockRelease(wakeRequested = SupervisionService.consumeWakePendingForTest()) { /* relève réussie */ }
        assertFalse("Le WakeLock doit être libéré à la fin de la relève", SupervisionService.isWakeLockHeldForTest())

        // 5. Même en cas d'exception pendant la relève, le WakeLock est libéré.
        svc.onMessage(msg, "default")
        assertTrue("Le WakeLock doit être repris sur un second signal", SupervisionService.isWakeLockHeldForTest())
        val caught = runCatching {
            SupervisionService.runWithWakeLockRelease(wakeRequested = SupervisionService.consumeWakePendingForTest()) {
                throw IllegalStateException("panne simulée")
            }
        }.exceptionOrNull()
        assertNotNull("L'exception doit être propagée après libération", caught)
        assertFalse("Le WakeLock doit être libéré même en cas d'erreur", SupervisionService.isWakeLockHeldForTest())

        // 6. Un deuxième signal reçu pendant une relève garde le WakeLock jusqu'à la relève suivante.
        svc.onMessage(msg, "default")
        assertTrue(SupervisionService.isWakeLockHeldForTest())
        SupervisionService.runWithWakeLockRelease(wakeRequested = SupervisionService.consumeWakePendingForTest()) {
            // Un 2e signal arrive pendant la première relève.
            svc.onMessage(msg, "default")
        }
        assertTrue("Un second signal pendant la relève doit conserver le WakeLock", SupervisionService.isWakeLockHeldForTest())
        SupervisionService.runWithWakeLockRelease(wakeRequested = SupervisionService.consumeWakePendingForTest()) { /* seconde relève terminée */ }
        assertFalse("Le WakeLock est libéré une fois la seconde relève terminée", SupervisionService.isWakeLockHeldForTest())

        // 7. Point C16 : si Android refuse le démarrage du service en arrière-plan, wakeNow rend le WakeLock et remet wakePending à faux.
        SupervisionService.startServiceForWake = { false }
        svc.onMessage(msg, "default")
        assertFalse("Sur refus de démarrage, wakePending doit revenir à faux", SupervisionService.isWakePendingForTest())
        assertFalse("Sur refus de démarrage, le WakeLock doit être libéré", SupervisionService.isWakeLockHeldForTest())
    }
}
