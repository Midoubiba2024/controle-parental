package fr.controleparental.child.ui

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.data.CoffreDEssai
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.PolicyClient
import java.io.File
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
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
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Fiabilité réseau et synchronisation de la messagerie enfant (vrai magasin chiffré, vrai
 * PolicyClient/MessageAttachments, serveur HTTP intercepté en mémoire — rien ne sort).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatSyncTest {

    private val app: Application get() = ApplicationProvider.getApplicationContext()
    private lateinit var store: SupervisionStore

    @Before fun preparer() {
        CoffreDEssai.installer()
        store = SupervisionStore(app)
        store.completeEnrollment(
            SupervisionStore.Enrollment(
                deviceId = "tel-lea", familyId = "famille-durand", childId = "enfant-lea", mode = "standard",
                accessToken = "jeton-test", refreshToken = "refresh-test",
                expiresAt = System.currentTimeMillis() + 3_600_000L,
            ),
        )
    }

    @After fun nettoyer() {
        AttentionCoordinator.reset(app)
        MessageAttachments.cleanupCaptureDir(app)
    }

    private fun clientAvec(repondre: (Request) -> Pair<Int, String>): SupabaseClient {
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val req = chain.request()
            val (code, body) = repondre(req)
            Response.Builder()
                .request(req)
                .protocol(Protocol.HTTP_1_1)
                .code(code)
                .message(if (code in 200..299) "OK" else "ERR")
                .body(body.toResponseBody("application/json".toMediaType()))
                .build()
        }.build()
        return SupabaseClient(store, http)
    }

    @Test fun `nettoyage des vieux fichiers msg-capture sans supprimer le dossier ni une capture récente`() {
        val dir = File(app.cacheDir, "msg-capture").apply { mkdirs() }
        val seuil = System.currentTimeMillis() - 1_000L
        val ancien = File(dir, "capture-ancien.jpg").apply {
            writeBytes(byteArrayOf(1, 2, 3))
            setLastModified(seuil - 10_000L)
        }
        val actif = File(dir, "capture-actif.jpg").apply {
            writeBytes(byteArrayOf(4, 5, 6))
            setLastModified(seuil - 5_000L)
        }
        val recent = File(dir, "capture-recent.jpg").apply {
            writeBytes(byteArrayOf(7, 8, 9))
            setLastModified(seuil + 5_000L)
        }

        MessageAttachments.cleanupStaleCaptures(app, actif.absolutePath, seuil)
        assertTrue(dir.isDirectory)
        assertFalse(ancien.exists())
        assertTrue(actif.exists())
        assertTrue(recent.exists())

        MessageAttachments.cleanupStaleCaptures(app, null, seuil)
        assertTrue("Le dossier msg-capture ne doit jamais être supprimé", dir.isDirectory)
        assertFalse(actif.exists())
        assertTrue("Un fichier créé après l'ouverture doit être gardé", recent.exists())
    }

    @Test fun `existingMessageIds interroge par lots de 40 et retire les identifiants disparus`() = runBlocking {
        val ids = (1..85).map { "m-%03d".format(it) }
        val disparus = setOf("m-010", "m-055", "m-084")
        val lots = mutableListOf<Int>()
        val client = PolicyClient(store, clientAvec { req ->
            val inParam = req.url.queryParameter("id").orEmpty()
            assertTrue("filtre id=in.(...)", inParam.startsWith("in.(") && inParam.endsWith(")"))
            val chunk = inParam.removePrefix("in.(").removeSuffix(")").split(",").filter(String::isNotBlank)
            lots += chunk.size
            val arr = JSONArray()
            for (id in chunk) if (id !in disparus) arr.put(JSONObject().put("id", id))
            200 to arr.toString()
        })

        val vivants = client.existingMessageIds(ids)
        assertNotNull(vivants)
        assertEquals(listOf(40, 40, 5), lots)
        assertEquals(ids.toSet() - disparus, vivants)
    }

    @Test fun `nouvel essai après coupure avec pièce déjà rattachée - succès sans retéléverser ni orphelin`() = runBlocking {
        val chemins = mutableListOf<String>()
        val piece = MessageAttachments.PendingFile(
            id = "f1", kind = MessageAttachments.Kind.AUDIO, mimeType = "audio/mp4",
            fileName = "vocal.m4a", sizeBytes = 4, durationSec = 3, bytes = byteArrayOf(1, 2, 3, 4),
        )
        val client = PolicyClient(store, clientAvec { req ->
            val path = req.url.encodedPath
            chemins += "${req.method} $path"
            when {
                req.method == "POST" && path.endsWith("/messages") -> 201 to ""
                req.method == "GET" && path.endsWith("/message_attachments") ->
                    200 to JSONArray().put(JSONObject().put("id", "att-deja-la")).toString()
                else -> error("Appel inattendu (fichier orphelin) : ${req.method} $path")
            }
        })

        val res = client.postMessage(app, "msg-1", "Pièce jointe", listOf(piece), replyTo = null)
        assertTrue("L'envoi doit réussir : $res", res is SupabaseClient.Result.Ok)
        assertTrue(chemins.any { it.startsWith("GET ") && it.endsWith("/message_attachments") })
        assertFalse(chemins.any { it.contains("attachment_prepare_upload") || it.contains("/storage/v1/") || it.contains("attachment_attach_message") })
    }

    @Test fun `un HTTP 404 de proxy sur message_reactions échoue la lecture au lieu de basculer en ancien serveur`() = runBlocking {
        val msg = JSONArray().put(
            JSONObject()
                .put("id", "m1")
                .put("body", "Bonjour")
                .put("sender", "parent")
                .put("created_at", "2027-01-02T12:00:00+00:00")
                .put("read_at", JSONObject.NULL)
                .put("source_command_id", JSONObject.NULL)
                .put("reply_to", JSONObject.NULL)
                .put("child_hidden_at", JSONObject.NULL),
        ).toString()

        // 404 sans code PostgREST (portail captif / proxy) -> lecture ratée (null), pas ancien serveur.
        val proxy404 = PolicyClient(store, clientAvec { req ->
            val path = req.url.encodedPath
            when {
                path.endsWith("/messages") -> 200 to msg
                path.endsWith("/message_attachments") -> 200 to "[]"
                path.endsWith("/message_reactions") -> 404 to "<html>Not Found</html>"
                else -> 200 to "[]"
            }
        })
        assertNull(proxy404.conversation())

        // 404 avec code PostgREST PGRST205 -> vrai ancien serveur (modern = false).
        val ancienServeur = PolicyClient(store, clientAvec { req ->
            val path = req.url.encodedPath
            when {
                path.endsWith("/messages") -> 200 to msg
                path.endsWith("/message_attachments") -> 200 to "[]"
                path.endsWith("/message_reactions") -> 404 to """{"code":"PGRST205","message":"Could not find the table"}"""
                else -> 200 to "[]"
            }
        })
        val page = ancienServeur.conversation()
        assertNotNull(page)
        assertFalse(page!!.modern)
    }

    @Test fun `forgetMessage appelé sur le fil principal s'exécute hors fil principal et retire la commande`() {
        val cmdId = "cmd-miroir-1"
        AttentionCoordinator.deliverImportant(app, cmdId, "Coucou important")
        assertTrue(AttentionCoordinator.pending(app).any { it.id == cmdId })
        assertEquals(Looper.getMainLooper(), Looper.myLooper())

        AttentionCoordinator.forgetMessage(app, cmdId)
        val deadline = System.currentTimeMillis() + 3_000L
        while (System.currentTimeMillis() < deadline && AttentionCoordinator.pending(app).any { it.id == cmdId }) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(20)
        }
        assertFalse("La commande masquée doit être retirée de la file", AttentionCoordinator.pending(app).any { it.id == cmdId })
    }
}
