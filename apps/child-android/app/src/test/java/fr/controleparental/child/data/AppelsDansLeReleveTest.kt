package fr.controleparental.child.data

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import java.io.IOException
import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * LOT 38 — Les appels dans le relevé COMPLET : vrai relevé (MetricsCollector), vrai magasin
 * chiffré, vrai client. Seuls le serveur et le journal d'appels sont fictifs ; aucune requête
 * ne sort de la machine. Appareil, enfant et numéros FICTIFS.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppelsDansLeReleveTest {

    private val contexte: Context get() = ApplicationProvider.getApplicationContext()
    private val accord = CallSharing("telephone-lea", "2026-12-20T09:00:00+00:00")

    /** Ce que le serveur a reçu : chemin et corps, dans l'ordre. */
    private class Recue(val chemin: String, val requete: Request, val corps: String)
    private val recues = mutableListOf<Recue>()
    private var reponseAppels: () -> Pair<Int, String> = { 200 to """{"status":"ok"}""" }

    private val serveur = Interceptor { chaine ->
        val requete = chaine.request()
        val chemin = requete.url.encodedPath.substringAfter("/rest/v1/")
        recues += Recue(chemin, requete, Buffer().also { requete.body?.writeTo(it) }.readUtf8())
        val (code, corps) = when (chemin) {
            "rpc/calls_report" -> reponseAppels()
            "rpc/device_supervision_state" -> 200 to """{"state":"active"}"""
            else -> 201 to ""
        }
        // Jamais chaine.proceed() : la requête s'arrête ici.
        Response.Builder().request(requete).protocol(Protocol.HTTP_1_1).code(code).message("essai").body(corps.toResponseBody()).build()
    }

    /** Journal d'appels fictif, avec un appel de plus à chaque relevé. */
    private inner class Journal(val magasin: SupervisionStore) : CallLogSource {
        var lectures = 0
        private var dernier = 0L
        override fun isEnabledAndGranted() = magasin.callSharing != null
        override fun lastId(): Long { lectures++; return ++dernier }
        override fun after(id: Long): List<CallLogCollector.Entry> {
            lectures++
            return listOf(CallLogCollector.Entry(dernier, CallLogCollector.CallRow("incoming", "+33639980001", 5_000, System.currentTimeMillis() + 1_000)))
        }
    }

    private fun appairage(appareil: String) = SupervisionStore.Enrollment(
        deviceId = appareil, familyId = "famille-durand", childId = "enfant-lea", mode = "standard",
        accessToken = "jeton-d-essai", refreshToken = "rafraichissement-d-essai",
    )

    private lateinit var magasin: SupervisionStore
    private lateinit var journal: Journal

    @Before fun preparer() {
        CoffreDEssai.installer()
        CallStart.shared.clear()
        magasin = SupervisionStore(contexte)
        magasin.completeEnrollment(appairage("telephone-lea"))
        journal = Journal(magasin)
    }

    @After fun ranger() = CallStart.shared.clear()

    private fun releve(): MetricsCollector.Report {
        val client = SupabaseClient(magasin, OkHttpClient.Builder().addInterceptor(serveur).build())
        return runBlocking { MetricsCollector(contexte, magasin, client, journal, visible = { true }).collectAndUpload() }
    }

    /** Le serveur a enregistré l'accord [a]. */
    private fun accorder(a: CallSharing) =
        magasin.changeCallConsent(a.deviceId) { it.copy(server = CallConsent.Server(CallConsent.Sharing.ON, since = a.since)) }

    private fun appelsEnvoyes() = recues.filter { it.chemin == "rpc/calls_report" }
    private fun etatsEnvoyes() = recues.filter { it.chemin == "device_status" }

    @Test fun sansAccordRienNEstLuNiEnvoye() {
        repeat(2) { assertTrue(releve().errors.isEmpty()) }
        assertEquals(0, journal.lectures)
        assertEquals(0, appelsEnvoyes().size)
        assertEquals(2, etatsEnvoyes().size)
    }

    @Test fun avecAccordLeNumeroPartDansLeCorpsJamaisDansLAdresse() {
        accorder(accord)
        releve()
        assertEquals("premier relevé : seulement le point de départ", 0, appelsEnvoyes().size)
        releve()
        val envoi = appelsEnvoyes().single()
        assertEquals("POST", envoi.requete.method)
        assertNull("aucun paramètre dans l'adresse", envoi.requete.url.query)
        assertFalse(envoi.requete.url.toString().contains("39980001"))
        assertFalse(envoi.requete.headers.toString().contains("39980001"))
        val corps = JSONObject(envoi.corps)
        assertEquals(setOf("p_device_id", "p_calls"), corps.keys().asSequence().toSet())
        assertEquals("telephone-lea", corps.getString("p_device_id"))
        assertEquals("+33639980001", corps.getJSONArray("p_calls").getJSONObject(0).getString("number"))
        // Aucune autre requête ne porte le numéro.
        assertEquals(1, recues.count { it.corps.contains("39980001") })
    }

    @Test fun quoiQueRepondeLeServeurAuxAppelsBatterieEtProtectionsPartent() {
        // Avant : une erreur sur les appels empêchait l'envoi de la batterie et des protections.
        val reponses = mapOf<String, () -> Pair<Int, String>>(
            "partage refusé" to { 200 to """{"status":"not_shared"}""" },
            "fonction absente du serveur" to { 404 to """{"code":"PGRST202","message":"fonction absente"}""" },
            "serveur en panne" to { 500 to "" },
            "appareil refusé" to { 403 to """{"code":"42501","message":"device_required"}""" },
            "contenu refusé" to { 400 to """{"code":"22023","message":"invalid_calls"}""" },
            "coupure du réseau" to { throw IOException("réseau coupé") },
        )
        for ((cas, reponse) in reponses) {
            recues.clear(); CallStart.shared.clear()
            accorder(accord)
            reponseAppels = reponse
            releve()
            val rapport = releve()
            assertEquals("$cas : appels demandés", 1, appelsEnvoyes().size)
            assertTrue("$cas : ${rapport.errors}", rapport.errors.isEmpty())
            assertTrue(cas, rapport.statusWritten)
            assertEquals("$cas : état envoyé à chaque relevé", 2, etatsEnvoyes().size)
            assertTrue("$cas : l'état part AVANT les appels", recues.indexOf(etatsEnvoyes().last()) < recues.indexOf(appelsEnvoyes().single()))
        }
    }

    @Test fun partageRefuseParLeServeurOublieIciAussi() {
        accorder(accord)
        reponseAppels = { 200 to """{"status":"not_shared"}""" }
        releve(); releve()
        assertNull(magasin.callSharing)
        val lectures = journal.lectures
        releve()
        assertEquals("plus aucune lecture", lectures, journal.lectures)
    }

    @Test fun unNouvelAppairageCoupeLePartage() {
        accorder(accord)
        assertEquals(accord, SupervisionStore(contexte).callSharing)          // gardé sur le téléphone
        magasin.completeEnrollment(appairage("telephone-hugo"))
        assertNull(magasin.callSharing)
        // Le même appareil appairé de nouveau : coupé aussi.
        magasin.completeEnrollment(appairage("telephone-lea"))
        assertNull(magasin.callSharing)
    }

    @Test fun lAccordDUnAutreAppareilNeCompteJamais() {
        assertNull(accorder(accord.copy(deviceId = "telephone-hugo")))
        assertNull(magasin.callSharing)
        releve(); releve()
        assertEquals(0, journal.lectures)
    }

    @Test fun laFinDUnPartageNEffacePasUnAccordPlusRecent() {
        val nouveau = accord.copy(since = "2026-12-21T09:00:00+00:00")
        accorder(accord)
        accorder(nouveau)
        magasin.changeCallConsent("telephone-lea") { it.ended(accord) }
        assertEquals(nouveau, magasin.callSharing)
        magasin.changeCallConsent("telephone-lea") { it.ended(nouveau) }
        assertNull(magasin.callSharing)
    }

    @Test fun unePauseEntreDeuxRelevesFaitRepartirLesAppelsDuPresent() {
        accorder(accord)
        releve()
        assertNotNull(CallStart.shared.current())
        // Date de naissance changée par erreur, puis remise : le partage reprend, avec la MÊME date d'accord.
        magasin.changeCallConsent("telephone-lea") { it.copy(server = CallConsent.Server(CallConsent.Sharing.AGE)) }
        assertNull(CallStart.shared.current())
        accorder(accord)
        releve()
        assertEquals("aucun appel de la pause n'est envoyé", 0, appelsEnvoyes().size)
        releve()
        assertEquals(1, appelsEnvoyes().size)
    }

    @Test fun uneCoupureOublieeFaitRepartirLesAppelsDuPresent() {
        val h = 3_600_000L
        val t0 = System.currentTimeMillis()
        magasin.observeSupervision(visible = true, now = t0, nowElapsed = 0)
        magasin.observeSupervision(visible = false, now = t0 + h, nowElapsed = h)
        magasin.observeSupervision(visible = true, now = t0 + 2 * h, nowElapsed = 2 * h)
        CallStart.shared.open(CallStart.Point(accord, lastId = 1, startedAt = t0))
        magasin.observeSupervision(visible = true, now = t0 + 3 * h, nowElapsed = 3 * h)
        assertNotNull("coupure encore connue : elle sera écartée", CallStart.shared.current())
        magasin.observeSupervision(visible = true, now = t0 + 5 * 24 * h, nowElapsed = 5 * 24 * h)
        assertNull("coupure oubliée (4 jours) : on repart du présent", CallStart.shared.current())
    }
}
