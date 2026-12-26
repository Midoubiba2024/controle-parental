package fr.controleparental.child.compliance

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.Config
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.data.CallConsent
import fr.controleparental.child.data.CallConsent.Server
import fr.controleparental.child.data.CallConsent.Sharing
import fr.controleparental.child.data.CallSharing
import fr.controleparental.child.data.CoffreDEssai
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.location.BootClock
import java.io.IOException
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * LOT 38 — Échange sur l'accord des appels : vrai magasin chiffré, vrai client, vraie
 * notification. Seul le serveur est fictif ; aucune requête ne sort de la machine.
 * Appareil, dates et demandes FICTIFS.
 */
@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [34])
class CallConsentSyncTest {

    private val appareil = "telephone-hugo"
    private val matin = "2026-12-26T09:00:00+00:00"
    private val soir = "2026-12-26T19:00:00+00:00"

    private val appli: Application get() = ApplicationProvider.getApplicationContext()
    private val audio get() = appli.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val gestionnaire get() = appli.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val annoncee get() = shadowOf(gestionnaire).getNotification(NotificationIds.CALLS_REQUESTED) != null

    private fun etat(partage: String, depuis: String? = null, demande: String? = null) = JSONObject()
        .put("sharing", partage).put("since", depuis).put("stops", 0).put("terms_ok", true).put("result", "ok")
        .put("request", demande?.let { JSONObject().put("id", it).put("requested_at", matin) }).toString()

    /** Ce que le serveur a reçu, dans l'ordre, et ce qu'il répond. */
    private val recues = mutableListOf<Pair<String, JSONObject>>()
    private var serveur: (JSONObject) -> Pair<Int, String> = { 200 to etat("off") }
    private fun reponses() = recues.filter { it.first == "calls_consent_answer" }.map { it.second }

    private lateinit var magasin: SupervisionStore

    @Before fun preparer() {
        CoffreDEssai.installer()
        magasin = SupervisionStore(appli)
        appairer(appareil)
    }

    private fun appairer(telephone: String) = magasin.completeEnrollment(
        SupervisionStore.Enrollment(
            deviceId = telephone, familyId = "famille-durand", childId = "enfant-hugo", mode = "standard",
            accessToken = "jeton-d-essai", refreshToken = "rafraichissement-d-essai",
        ),
    )

    @After fun ranger() {
        audio.mode = AudioManager.MODE_NORMAL
        magasin.localSos = null
    }

    private fun echange() {
        val http = OkHttpClient.Builder().addInterceptor { chaine ->
            val requete = chaine.request()
            val corps = JSONObject(Buffer().also { requete.body!!.writeTo(it) }.readUtf8())
            recues += requete.url.encodedPath.substringAfterLast('/') to corps
            val (code, texte) = serveur(corps)
            // Jamais chaine.proceed() : la requête s'arrête ici.
            Response.Builder().request(requete).protocol(Protocol.HTTP_1_1).code(code).message("essai").body(texte.toResponseBody()).build()
        }.build()
        runBlocking { CallConsentSync.exchange(appli, magasin, SupabaseClient(magasin, http)) }
    }

    private fun choisir(accepte: Boolean) = magasin.changeCallConsent(appareil) { it.answered(accepte, "2026-12-26", if (accepte) "empreinte" else null) }

    // --- Réponses de l'enfant ------------------------------------------------------------

    @Test fun lesReponsesPartentDansLOrdrePuisLEtatEstRelu() {
        magasin.changeCallConsent(appareil) { it.copy(server = Server(Sharing.ON, since = matin)) }
        choisir(false)
        choisir(true)
        serveur = { corps -> 200 to if (corps.opt("p_accept") == false) etat("off") else etat("on", soir) }
        echange()
        assertEquals(listOf("calls_consent_answer", "calls_consent_answer", "calls_consent_sync"), recues.map { it.first })
        val (retrait, accord) = reponses()
        assertFalse(retrait.getBoolean("p_accept"))
        assertTrue(accord.getBoolean("p_accept"))
        assertEquals("2026-12-26", accord.getString("p_version"))
        assertEquals("empreinte", accord.getString("p_text_hash"))
        assertTrue(recues.all { it.second.getString("p_device_id") == appareil })
        assertEquals("un nouveau partage, qui repart du soir", CallSharing(appareil, soir), magasin.callSharing)
    }

    @Test fun sansReponseDuServeurRienNeSePerd() {
        magasin.changeCallConsent(appareil) { it.copy(server = Server(Sharing.ON, since = matin)) }
        choisir(false)
        val attend = magasin.callConsent
        val pannes = mapOf<String, () -> Pair<Int, String>>(
            "réseau coupé" to { throw IOException("réseau coupé") },
            "fonction absente du serveur" to { 404 to """{"code":"PGRST202","message":"fonction absente"}""" },
            "serveur en panne" to { 500 to "" },
            "réponse illisible" to { 200 to "null" },
        )
        for ((cas, panne) in pannes) {
            serveur = { panne() }
            echange()
            assertEquals("$cas : le retrait attend toujours", attend, magasin.callConsent)
            assertNull("$cas : aucun appel lu", magasin.callSharing)
        }
        serveur = { 200 to etat("off") }
        echange()
        assertEquals(emptyList<CallConsent.Answer>(), magasin.callConsent?.waiting)
    }

    @Test fun laReponseDUnAncienAppairageNeToucheJamaisLeNouveau() {
        serveur = { appairer("autre-appairage"); 200 to etat("on", soir, demande = "demande-1") }
        echange()
        assertNull(magasin.callConsent)
        assertNull(magasin.callSharing)
        assertFalse(annoncee)
    }

    @Test fun leTelephoneDitSIlPeutLireLeJournal() {
        echange()
        shadowOf(appli).grantPermissions(Manifest.permission.READ_CALL_LOG)
        echange()
        assertEquals(listOf(false, true), recues.map { it.second.getBoolean("p_can_read") })
    }

    // --- Demande des parents ----------------------------------------------------------------

    @Test fun uneSeuleNotificationParDemande() {
        serveur = { 200 to etat("off", demande = "demande-1") }
        echange()
        assertTrue(annoncee)
        gestionnaire.cancelAll()
        echange()
        assertFalse("balayée par l'enfant : elle ne revient pas", annoncee)
        serveur = { 200 to etat("off", demande = "demande-2") }
        echange()
        assertTrue("nouvelle demande", annoncee)
    }

    @Test fun laNotificationDisparaitAvecLaDemande() {
        serveur = { 200 to etat("off", demande = "demande-1") }
        echange()
        serveur = { 200 to etat("off") }
        echange()
        assertFalse("annulée par un parent", annoncee)
        magasin.changeCallConsent(appareil) { it.copy(opened = "demande-2") }
        serveur = { 200 to etat("off", demande = "demande-2") }
        echange()
        assertFalse("déjà lue dans l'application", annoncee)
    }

    @Test fun rienPendantUnAppelNiUnSos() {
        serveur = { 200 to etat("off", demande = "demande-1") }
        audio.mode = AudioManager.MODE_IN_CALL
        echange()
        assertFalse("pendant un appel", annoncee)
        audio.mode = AudioManager.MODE_NORMAL
        magasin.localSos = SupervisionStore.LocalSos("sos-1", BootClock.bootCount(appli), BootClock.elapsedMs())
        echange()
        assertFalse("pendant un SOS", annoncee)
        magasin.localSos = null
        echange()
        assertTrue("la demande n'est pas perdue", annoncee)
    }

    @Test fun notificationsCoupeesLaDemandeSeraAnnonceePlusTard() {
        serveur = { 200 to etat("off", demande = "demande-1") }
        shadowOf(gestionnaire).setNotificationsEnabled(false)
        echange()
        assertNull(magasin.callConsent?.notified)
        shadowOf(gestionnaire).setNotificationsEnabled(true)
        echange()
        assertTrue(annoncee)
    }

    // --- Début du partage ------------------------------------------------------------------------

    @Test fun unRelevePourChaqueNouveauPartage() {
        val a = CallSharing(appareil, matin)
        val b = CallSharing(appareil, soir)
        CallConsentSync.justStarted(null)
        assertEquals(listOf(true, false, true, false, false, true), listOf(a, a, b, b, null, b).map(CallConsentSync::justStarted))
    }

    @Test fun rienSurUneTabletteSansTelephone() {
        shadowOf(appli.packageManager).setSystemFeature(PackageManager.FEATURE_TELEPHONY, false)
        assertFalse(CallConsentSync.available(appli))
        shadowOf(appli.packageManager).setSystemFeature(PackageManager.FEATURE_TELEPHONY, true)
        assertEquals(Config.featureCallLog, CallConsentSync.available(appli))
    }
}
