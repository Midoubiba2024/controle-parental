package fr.controleparental.child.sync

import android.app.Application
import android.content.Context
import android.content.pm.PackageInfo
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.data.CoffreDEssai
import fr.controleparental.child.data.SupervisionStore
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import org.unifiedpush.android.connector.UnifiedPush

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@LooperMode(LooperMode.Mode.PAUSED)
class WakeUpdateTest {
    @Test
    fun repriseAvecDistributeurMemoriseSansReponsePuisAdresseAcceptee() = runBlocking {
        val app = ApplicationProvider.getApplicationContext<Application>()
        CoffreDEssai.installer()
        SupervisionStore(app).completeEnrollment(
            SupervisionStore.Enrollment("telephone-lea", "famille-durand", "lea", "standard", "essai", "essai"),
        )
        shadowOf(app.packageManager).installPackage(PackageInfo().apply { packageName = "com.google.android.gms" })
        // État de la v588 : distributeur mémorisé, sans confirmation et sans échéance.
        UnifiedPush.saveDistributor(app, app.packageName)
        val prefs = app.getSharedPreferences("device_wake_push", Context.MODE_PRIVATE)
        assertTrue(prefs.all.isEmpty())
        assertEquals(DeviceWakeClient.WakeStatus.Pending, DeviceWakeClient.status(app))
        val requests = mutableListOf<String>()
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val name = chain.request().url.pathSegments.last()
            requests += name
            val body = when (name) {
                "device_push_vapid_key" -> """{"ready":true,"vapid_public_key":"${"B".repeat(87)}"}"""
                "device_push_register" -> "{}"
                else -> error("Requête inattendue : $name")
            }
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
                .code(200).message("essai").body(body.toResponseBody()).build()
        }.build()

        // Même entrée que MY_PACKAGE_REPLACED et le démarrage du service, sans ouvrir l'écran.
        val started = DeviceWakeClient.register(app, http)
        assertTrue("Inscription attendue, état obtenu : ${DeviceWakeClient.status(app)}", started)
        assertFalse(DeviceWakeClient.register(app, http))
        val broadcasts = shadowOf(app).broadcastIntents.filter {
            it.action == "org.unifiedpush.android.distributor.REGISTER" && it.`package` == app.packageName
        }
        assertEquals(1, broadcasts.size)
        assertEquals(listOf("device_push_vapid_key"), requests)
        // Seule l'adresse normalement fournie par Google est simulée ici.
        assertTrue(DeviceWakeClient.registerEndpoint(app, "https://exemple.invalid/reveil", "publique", "essai", http))
        assertEquals(listOf("device_push_vapid_key", "device_push_register"), requests)
        assertEquals(DeviceWakeClient.WakeStatus.Active, DeviceWakeClient.status(app))
        assertEquals("active", prefs.getString("wake_state", null))
    }
}
