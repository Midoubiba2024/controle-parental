package fr.controleparental.child.filter

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.data.CoffreDEssai
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.data.SupabaseClient
import java.time.Instant
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FilterReportsTest {
    @Test fun aucunConstatSansSupervisionOuSousUnAutreAppairage() {
        assertFalse(FilterQueue.allowed(null, null, true))
        assertFalse(FilterQueue.allowed("A", "B", true))
        assertFalse(FilterQueue.allowed("A", "A", false))
        assertTrue(FilterQueue.allowed("A", "A", true))
        val q = FilterQueue(null, "A")
        q.add(FilterReason.REVOKED, false, false, "unknown", Instant.now())
        q.add(FilterReason.ACTIVE, true, false, "manual", Instant.EPOCH)
        val restored = FilterQueue(q.toString(), "A")
        assertEquals(2L, restored.pending.getJSONObject(1).getLong("p_seq"))
        assertEquals(q.toString(), restored.toString())
        assertEquals(0, FilterQueue(q.toString(), "B").pending.length())
        assertEquals(FilterReason.LOOP, FilterReason.of(FilterState.SUSPENDED_UPSTREAM, true))
        assertEquals(FilterReason.UPSTREAM, FilterReason.of(FilterState.SUSPENDED_UPSTREAM))
        assertEquals(FilterReason.UNKNOWN, FilterReason.of(FilterState.OFF))
    }

    @Test fun sansNotificationVisibleLeServiceNeMetRienEnAttente() {
        CoffreDEssai.installer()
        val contexte = ApplicationProvider.getApplicationContext<Context>()
        val store = SupervisionStore(contexte)
        store.completeEnrollment(SupervisionStore.Enrollment(
            deviceId = "A", familyId = "DURAND", childId = "Léa", mode = "standard",
            accessToken = "essai", refreshToken = "essai",
        ))
        val cache = FilterCache(contexte)
        assertFalse(FilterReports.observe(contexte, "A", FilterState.OFF, FilterReason.REVOKED))
        assertNull(cache.reports)
    }

    @Test fun ancienServeurConserveChaqueEtatEtSeulOnRevokeDateLeRetrait() = runBlocking {
        CoffreDEssai.installer()
        val store = SupervisionStore(ApplicationProvider.getApplicationContext<Context>())
        store.completeEnrollment(SupervisionStore.Enrollment(
            deviceId = "A", familyId = "DURAND", childId = "Léa", mode = "standard",
            accessToken = "essai", refreshToken = "essai",
        ))
        val rows = mutableListOf<String>()
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val req = chain.request()
            val rpc = req.url.encodedPath.endsWith("/rpc/report_filter_state")
            if (!rpc) {
                check(req.url.encodedPath.endsWith("/filter_status"))
                rows += Buffer().also { req.body!!.writeTo(it) }.readUtf8()
            }
            Response.Builder().request(req).protocol(Protocol.HTTP_1_1).code(if (rpc) 404 else 201)
                .message("essai").body("""{"code":"PGRST202"}""".toResponseBody()).build()
        }.build()
        val client = FilterClient(store, SupabaseClient(store, http))
        for (reason in listOf(FilterReason.LOOP, FilterReason.ACTIVE, FilterReason.REVOKED)) {
            val q = FilterQueue(null, "A")
            q.add(reason, reason == FilterReason.ACTIVE, false, "unknown", Instant.now())
            val event = q.pending.getJSONObject(0)
            assertFalse(client.sendStatus(event) { false })
            assertTrue(client.sendStatus(event) { true })
        }
        val sent = rows.map { JSONArray(it).getJSONObject(0) }
        assertEquals(listOf(false, true, false), sent.map { it.getBoolean("vpn_active") })
        assertEquals(listOf(false, false, true), sent.map { it.has("last_revoked_at") })
        assertFalse(FilterQueue.deliver({ "http_503" }, { error("pas de double envoi") }))
    }
}
