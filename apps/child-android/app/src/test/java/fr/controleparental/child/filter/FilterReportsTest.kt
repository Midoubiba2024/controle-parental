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
    @Test fun leRedemarragePrecedeLaRepriseAutomatique() {
        val avant = FilterQueue(null, "A")
        avant.add(FilterReason.ACTIVE, true, false, "manual", Instant.EPOCH)
        val q = FilterQueue(avant.toString(), "A")
        q.add(FilterReason.RESTART, false, false, "unknown", Instant.EPOCH.plusSeconds(1))
        q.add(FilterReason.ACTIVE, true, false, "automatic", Instant.EPOCH.plusSeconds(5))
        assertEquals("restart", q.pending.getJSONObject(1).getString("p_reason"))
        assertEquals("active", q.pending.getJSONObject(2).getString("p_reason"))
        assertEquals("automatic", q.pending.getJSONObject(2).getString("p_recovery"))
    }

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

    @Test fun unRefusDefinitifNeBloquePasLaReprise() = runBlocking {
        CoffreDEssai.installer()
        val contexte = ApplicationProvider.getApplicationContext<Context>()
        val store = SupervisionStore(contexte)
        store.completeEnrollment(SupervisionStore.Enrollment(
            deviceId = "A", familyId = "DURAND", childId = "Léa", mode = "standard",
            accessToken = "essai", refreshToken = "essai",
        ))
        val cache = FilterCache(contexte)
        val q = FilterQueue(null, "A")
        q.add(FilterReason.LOOP, false, false, "unknown", Instant.now())
        q.add(FilterReason.ACTIVE, true, false, "automatic", Instant.now())
        cache.saveReports(q)
        val envoyes = mutableListOf<String>()
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val req = chain.request()
            check(req.url.encodedPath.endsWith("/rpc/report_filter_state"))
            val body = org.json.JSONObject(Buffer().also { req.body!!.writeTo(it) }.readUtf8())
            envoyes += body.getString("p_reason")
            val refus = envoyes.size == 1
            Response.Builder().request(req).protocol(Protocol.HTTP_1_1).code(if (refus) 400 else 204)
                .message("essai").body((if (refus) """{"code":"22023"}""" else "").toResponseBody()).build()
        }.build()
        val client = FilterClient(store, SupabaseClient(store, http))
        FilterReports.drain(cache, "A", { envoyes.size < 3 }) { client.sendStatus(it) { true } }
        assertEquals(listOf("unstable_loop", "active"), envoyes)
        assertEquals(0, cache.loadReports("A").pending.length())
        for (code in listOf("http_0", "http_408", "http_429", "http_503", "http_401", "auth_http_400"))
            assertFalse(code, FilterQueue.deliver({ code }, { error("pas de repli") }))
        for (code in listOf("http_400", "22023", "http_403:42501", "42501"))
            assertTrue(code, FilterQueue.deliver({ code }, { error("pas de repli") }))
    }

    @Test fun longueInstabiliteGardeLesEpisodesRecentsEtLeDernierEtat() {
        val q = FilterQueue(null, "A")
        repeat(501) { i ->
            val actif = i % 2 == 1
            q.add(if (actif) FilterReason.ACTIVE else FilterReason.LOOP, actif, false, "unknown", Instant.EPOCH.plusSeconds(i.toLong()))
            assertTrue(q.pending.length() <= 200)
        }
        val rows = FilterQueue(q.toString(), "A").pending
        assertEquals(199, rows.length())
        for (i in 0 until rows.length()) {
            assertEquals(303L + i, rows.getJSONObject(i).getLong("p_seq"))
            assertEquals(i % 2 == 1, rows.getJSONObject(i).getBoolean("p_vpn"))
        }
        q.add(FilterReason.ACTIVE, true, false, "automatic", Instant.EPOCH.plusSeconds(501))
        assertEquals(502L, q.pending.getJSONObject(199).getLong("p_seq"))
    }

    @Test fun compteurIndependantDuJsonDeLaFile() {
        CoffreDEssai.installer()
        val cache = FilterCache(ApplicationProvider.getApplicationContext<Context>())
        val q = FilterQueue(null, "A")
        q.add(FilterReason.REVOKED, false, false, "unknown", Instant.now())
        cache.saveReports(q)
        val champ = FilterCache::class.java.getDeclaredField("prefs").apply { isAccessible = true }
        val prefs = champ.get(cache) as android.content.SharedPreferences
        for (texte in listOf("{", """{"device":"A","pending":[{}],"seq":1}""")) {
            prefs.edit().putString("filter_reports", texte).commit()
            val relu = cache.loadReports("A")
            assertEquals(0, relu.pending.length())
            assertNull(relu.reason)
            relu.add(FilterReason.ACTIVE, true, false, "unknown", Instant.now())
            assertEquals(2L, relu.pending.getJSONObject(0).getLong("p_seq"))
        }
        assertEquals(0L, cache.loadReports("B").sequence)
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
