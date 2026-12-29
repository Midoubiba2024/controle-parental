package fr.controleparental.child.sync

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Lot B1 — contrat d'intégration du connecteur UnifiedPush officiel. */
class DeviceWakeContractTest {
    private val service = File("src/main/java/fr/controleparental/child/sync/DeviceWakeService.kt").readText()

    @Test
    fun `le connecteur officiel enregistre le téléphone et fournit les clés`() {
        val gradle = File("build.gradle.kts").readText()
        assertTrue(gradle.contains("org.unifiedpush.android:connector:3.0.10"))
        assertTrue(service.contains("class DeviceWakeService : PushService()"))
        assertTrue(service.contains("device_push_vapid_key"))
        assertTrue(service.contains("tryUseCurrentOrDefaultDistributor"))
        assertTrue(service.contains("UnifiedPush.register(activity, vapid = vapid)"))
        assertTrue(service.contains("endpoint.pubKeySet"))
        assertTrue(service.contains("keys.pubKey") && service.contains("keys.auth"))
    }

    @Test
    fun `le service est interne et le signal force une relève immédiate`() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android:name=\".sync.DeviceWakeService\""))
        assertTrue(manifest.contains("org.unifiedpush.android.connector.PUSH_EVENT"))
        assertFalse(manifest.contains("DeviceWakeReceiver"))
        assertTrue(service.contains("SupervisionService.wakeNow(this)"))
        val supervision = File("src/main/java/fr/controleparental/child/service/SupervisionService.kt").readText()
        assertTrue(supervision.contains("wakePending.get() && netJob?.isActive != true"))
    }

    @Test
    fun `l application lance l enregistrement après appairage et le retrait efface tout`() {
        val screen = File("src/main/java/fr/controleparental/child/ui/MyDataScreen.kt").readText()
        assertTrue(screen.contains("DeviceWakeClient.register(context)"))
        assertTrue(service.contains("UnifiedPush.unregister(context)"))
        assertTrue(service.contains("device_push_unregister"))
    }
}
