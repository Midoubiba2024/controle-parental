package fr.controleparental.child.sync

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Lot B1 — contrat d'intégration du connecteur UnifiedPush + distributeur FCM embarqué. */
class DeviceWakeContractTest {
    private val service = File("src/main/java/fr/controleparental/child/sync/DeviceWakeService.kt").readText()

    @Test
    fun `le connecteur officiel et le distributeur FCM embarque sont declares`() {
        val gradle = File("build.gradle.kts").readText()
        assertTrue(gradle.contains("org.unifiedpush.android:connector:3.0.10"))
        assertTrue(gradle.contains("org.unifiedpush.android:embedded-fcm-distributor:3.1.0"))
        assertTrue(service.contains("class DeviceWakeService : PushService()"))
        assertTrue(service.contains("device_push_vapid_key"))
        assertTrue(service.contains("UnifiedPush.saveDistributor"))
        assertTrue(service.contains("UnifiedPush.register(app, vapid = vapid)"))
        assertTrue(service.contains("endpoint.pubKeySet"))
        assertTrue(service.contains("keys.pubKey") && service.contains("keys.auth"))
    }

    @Test
    fun `le service est interne et le signal force une releve immediate`() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android:name=\".sync.DeviceWakeService\""))
        assertTrue(manifest.contains("org.unifiedpush.android.connector.PUSH_EVENT"))
        assertFalse(manifest.contains("DeviceWakeReceiver"))
        assertTrue(service.contains("SupervisionService.wakeNow(this)"))
        val supervision = File("src/main/java/fr/controleparental/child/service/SupervisionService.kt").readText()
        assertTrue(supervision.contains("wakePending.get() && netJob?.isActive != true"))
    }

    @Test
    fun `enregistrement lance apres appairage, au demarrage du service, apres MAJ et efface au retrait`() {
        val pairing = File("src/main/java/fr/controleparental/child/ui/PairingController.kt").readText()
        val supervision = File("src/main/java/fr/controleparental/child/service/SupervisionService.kt").readText()
        val boot = File("src/main/java/fr/controleparental/child/service/BootReceiver.kt").readText()
        val metrics = File("src/main/java/fr/controleparental/child/service/MetricsWorker.kt").readText()
        val screen = File("src/main/java/fr/controleparental/child/ui/MyDataScreen.kt").readText()
        assertTrue(pairing.contains("DeviceWakeClient.register(app)"))
        assertTrue(supervision.contains("DeviceWakeClient.register(applicationContext)"))
        assertTrue(boot.contains("DeviceWakeClient.register(appContext)"))
        assertTrue(metrics.contains("DeviceWakeClient.register(applicationContext)"))
        assertTrue(screen.contains("DeviceWakeClient.register(context)"))
        assertTrue(service.contains("UnifiedPush.unregister(app)"))
        assertTrue(service.contains("device_push_unregister"))
    }
}
