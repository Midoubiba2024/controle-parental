package fr.controleparental.child.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * LOT 20 — Compléments du SOS : le SOS part toujours d'abord, les messages ne sont
 * jamais un préalable ; file hors ligne ; bouton « Appeler » = composeur pré-rempli,
 * jamais d'appel passé à la place de l'enfant ; aucune autorisation caméra, appel ou SMS.
 */
class SosExtrasTest {

    private val now = 1_800_000_000_000L
    private fun note(id: String, sos: String, at: Long = now, state: SosExtras.State = SosExtras.State.PENDING) =
        SosExtras.Note(id, sos, "lost", null, at, state)

    @Test
    fun `aucun message ne part avant que le serveur connaisse le SOS`() {
        val notes = listOf(note("n1", "sosA"), note("n2", "sosB"))
        assertTrue("SOS inconnu du serveur : rien ne part", SosExtras.toSend(notes, emptySet(), now).isEmpty())
        assertEquals(listOf("n1"), SosExtras.toSend(notes, setOf("sosA"), now).map { it.id })
    }

    @Test
    fun `l'envoi du SOS ne dépend pas des compléments`() {
        // LocationRepository.startSos ne prend AUCUN complément en paramètre obligatoire et
        // n'attend rien : le SOS reste une seule écriture, au premier appui.
        val src = File("src/main/java/fr/controleparental/child/location/LocationRepository.kt").readText()
        val startSos = src.substringAfter("suspend fun startSos(").substringBefore("\n    }\n")
        assertFalse("startSos ne doit pas toucher aux compléments", startSos.contains("SosExtras"))
        // La barre fixe envoie directement le SOS. Les compléments défilent avec l'état.
        val views = File("src/main/java/fr/controleparental/child/ui/components/SosViews.kt").readText()
        val section = views.substringAfter("fun SosSection(").substringBefore("\n}\n")
        val sosButton = section.indexOf("actions.sos()")
        val call112 = section.indexOf("actions.dial(Config.EMERGENCY_NUMBER)")
        assertTrue("le bouton SOS doit venir avant le 112", sosButton in 1 until call112)
        assertFalse("aucun complément dans la barre", section.contains("SosExtrasCard("))
        val details = views.substringAfter("fun SosDetails(").substringBefore("\n}\n")
        assertTrue("compléments sous l'état", details.indexOf("SosStatus(") in 1 until details.indexOf("SosExtrasCard("))
        val home = File("src/main/java/fr/controleparental/child/ui/tabs/HomeTab.kt").readText()
        assertTrue(home.indexOf("SosDetails(") in 1 until home.indexOf("SosSection("))
        // Seulement une fois l'envoi terminé (pas pendant « Envoi… ») et s'il n'a pas échoué.
        val screen = File("src/main/java/fr/controleparental/child/ui/MyDataScreen.kt").readText()
        val id = screen.substringAfter("extrasSosId =").substringBefore("\n")
        assertTrue("compléments affichés pendant l'envoi : $id", id.contains("!sosBusy") && id.contains("sosFailedId == null"))
    }

    @Test
    fun `file hors ligne - ordre conservé, rejeu sans doublon, messages trop vieux abandonnés`() {
        val notes = listOf(note("n2", "s", now - 1_000), note("n1", "s", now - 5_000), note("old", "s", now - SosExtras.MAX_AGE_MS - 1))
        assertEquals(listOf("n1", "n2"), SosExtras.toSend(notes, setOf("s"), now).map { it.id })
        val decoded = SosExtras.decode(SosExtras.encode(notes))
        assertEquals(notes, decoded)
        assertEquals(2, SosExtras.prune(notes, now).size)
        // Déjà envoyé ou refusé : jamais renvoyé.
        assertTrue(SosExtras.toSend(listOf(note("x", "s", state = SosExtras.State.SENT), note("y", "s", state = SosExtras.State.REFUSED)), setOf("s"), now).isEmpty())
        assertTrue(SosExtras.decode("pas du json").isEmpty())
    }

    @Test
    fun `résultat d'envoi - réseau et session repris, refus définitif retenu`() {
        assertEquals(SosExtras.Outcome.Sent, SosExtras.outcome("""{"id":"n1","created_at":"2026-12-09T10:00:00Z"}""", null))
        assertEquals(SosExtras.Outcome.Refused, SosExtras.outcome("""{"error":"not_allowed"}""", null))
        assertEquals(SosExtras.Outcome.Refused, SosExtras.outcome("""{"error":"too_many"}""", null))
        assertEquals(SosExtras.Outcome.Retry, SosExtras.outcome(null, "http_0"))
        assertEquals(SosExtras.Outcome.Retry, SosExtras.outcome(null, "http_503"))
        assertEquals(SosExtras.Outcome.Retry, SosExtras.outcome(null, "refresh_http_0"))
        assertEquals(SosExtras.Outcome.Retry, SosExtras.outcome(null, "http_429"))
        assertEquals(SosExtras.Outcome.Refused, SosExtras.outcome(null, "http_400:22023"))
        assertEquals(SosExtras.Outcome.Retry, SosExtras.outcome("illisible", null))
    }

    @Test
    fun `messages - rapides connus, texte libre de 200 caractères au plus`() {
        assertTrue(SosExtras.valid("lost", null))
        assertFalse(SosExtras.valid("inconnu", null))
        assertTrue(SosExtras.valid(null, "Je suis près de la gare"))
        assertFalse(SosExtras.valid(null, "   "))
        assertFalse(SosExtras.valid(null, "a".repeat(201)))
        assertEquals("Près de la gare", SosExtras.cleanText(" Près de\nla   gare "))
        // Codes identiques à ceux du serveur (0070) et du catalogue de la fonction de relais.
        assertEquals(listOf("lost", "danger", "call_me", "battery_low"), SosExtras.Quick.entries.map { it.code })
    }

    @Test
    fun `bouton Appeler - composeur pré-rempli, jamais d'appel automatique`() {
        assertEquals("tel:+33639980001", SosCall.dialUri("+33639980001"))
        assertNull("numéro invalide : rien n'est composé", SosCall.dialUri("06 39 98 00 01"))
        assertNull(SosCall.dialUri("+33639980001;appel"))
        val main = File("src/main/java")
        val sources = main.walkTopDown().filter { it.extension == "kt" }.map { it.readText() }.joinToString("\n")
        assertFalse(Regex("""Intent\.ACTION_CALL\b""").containsMatchIn(sources))
        assertFalse(Regex(""""android\.intent\.action\.CALL"""").containsMatchIn(sources))
    }

    @Test
    fun `contacts synchronisés - numéros valides seulement, gardés hors ligne`() {
        val body = """{"contacts":[{"label":"Papa","phone":"+33639980001"},{"label":"Maman","phone":"+33639980002"},
            |{"label":"","phone":"+33639980003"},{"label":"Faux","phone":"0639980004"},{"label":"Papa bis","phone":"+33639980001"}]}""".trimMargin()
        val c = SosCall.parse(body)!!
        assertEquals(listOf("Papa", "Maman"), c.map { it.label })
        assertEquals(c, SosCall.parse(SosCall.encode(c)))
        assertNull(SosCall.parse("""{"error":"forbidden"}"""))
    }

    @Test
    fun `aucune autorisation caméra, appel, SMS ni accès aux médias dans le manifeste`() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        for (p in listOf("CAMERA", "CALL_PHONE", "SEND_SMS", "READ_MEDIA_IMAGES", "READ_EXTERNAL_STORAGE", "RECORD_AUDIO")) {
            assertFalse("autorisation interdite : $p", manifest.contains("android.permission.$p\""))
        }
        val approved = File("../autorisations-attendues.txt").readLines().map { it.substringBefore("#").trim() }
        assertFalse(approved.any { it.endsWith(".CAMERA") || it.endsWith(".CALL_PHONE") || it.endsWith(".SEND_SMS") })
    }

    @Test
    fun `fin d'appairage - messages, photos et contacts de l'ancienne famille effacés`() {
        // Invariant (c) : ré-appairé ailleurs, l'enfant ne doit jamais « Appeler Maman »
        // vers un parent de l'ancien appairage, ni renvoyer d'anciens compléments.
        val release = File("src/main/java/fr/controleparental/child/service/Unenrollment.kt").readText()
            .substringAfter("suspend fun release(")
        assertTrue(release.contains("SosExtrasStore(context).clear()"))
        // … ni envoi encore planifié, ni photo en cours de prise (son EXIF porte la position).
        assertTrue("tâche d'envoi non annulée", release.contains("SosExtrasSender.cancel(context)"))
        assertTrue("dossier de prise de vue non vidé", release.contains("SosExtrasSender.captureDir(context).deleteRecursively()"))
        val card = File("src/main/java/fr/controleparental/child/location/SosExtrasCard.kt").readText()
        assertFalse("la carte doit utiliser le même dossier que l'effacement", card.contains("\"sos-capture\""))
        val store = File("src/main/java/fr/controleparental/child/location/SosExtrasStore.kt").readText()
        val clear = store.substringAfter("fun clear()").substringBefore("\n")
        assertTrue("clear() doit vider les préférences ET le dossier des photos", clear.contains("prefs.edit().clear()") && clear.contains("photoDir"))
    }

    @Test
    fun `invariant b - seule exception, les compléments d'un SOS de l'enfant partent sans supervision visible`() {
        // Invariant (b) : aucune collecte sans notification de supervision VISIBLE — seul le SOS
        // déclenché par l'enfant passe toujours. Son message et ses photos lui sont ASSIMILÉS
        // (même geste, même SOS) : ils partent même si la notification est masquée. Ce test
        // documente cette exception et la borne : l'envoyeur des compléments n'appelle QUE les
        // RPC liées à un SOS (le serveur exige un SOS de cet enfant, de moins de 24 h).
        val sender = File("src/main/java/fr/controleparental/child/location/SosExtrasSender.kt").readText()
        val rpcs = Regex("""rpc\("([a-z_]+)"""").findAll(sender).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("sos_add_note", "sos_photo_upload", "sos_call_contacts"), rpcs)
        // Chaque envoi porte l'identifiant du SOS (p_sos) ; la lecture des contacts n'envoie rien.
        for (name in listOf("sos_add_note", "sos_photo_upload")) {
            val call = sender.substringBefore("rpc(\"$name\"").takeLast(600)
            assertTrue("$name doit être lié à un SOS (p_sos)", call.contains("\"p_sos\""))
        }
        assertFalse("l'exception ne doit pas passer par la vérification de supervision", sender.contains("supervisionVisible"))
        // Aucune autre collecte n'a cette exception : elles restent soumises à la supervision visible.
        for (f in listOf("LocationCoordinator.kt", "GeofenceBroadcastReceiver.kt")) {
            val src = File("src/main/java/fr/controleparental/child/location/$f").readText()
            assertTrue("$f doit rester soumis à la supervision visible", src.contains("supervisionVisible"))
        }
        assertTrue(File("src/main/java/fr/controleparental/child/data/ReportRunner.kt").readText().contains("supervisionVisible"))
    }

    @Test
    fun `transparence - moyens d'alerte actifs annoncés à l'enfant`() {
        val c = SosCall.channels("""{"contacts":[],"channels":{"push":false,"sms":true,"whatsapp":false}}""")!!
        assertEquals(SosCall.Channels(push = false, sms = true, whatsapp = false), c)
        assertEquals(c, SosCall.channels(SosCall.encodeChannels(c)))
        assertNull(SosCall.channels("""{"contacts":[]}"""))
    }

    // --- LOT 24 — anti-rebond des messages rapides --------------------------------------

    @Test
    fun `message rapide - le même n'est pas renvoyé pour le même SOS dans les 30 s`() {
        val first = note("n1", "sosA", at = now)
        val notes = listOf(first)
        // 10 appuis en 3 s (constat du 10/12/2026) : tous vus comme des doublons du premier.
        (1..9).forEach { i -> assertEquals(first, SosExtras.recentQuick(notes, "sosA", "lost", now + i * 300L)) }
        assertEquals(first, SosExtras.recentQuick(notes, "sosA", "lost", now + SosExtras.QUICK_REPEAT_MS - 1))
        assertNull("fenêtre passée : le message peut repartir", SosExtras.recentQuick(notes, "sosA", "lost", now + SosExtras.QUICK_REPEAT_MS))
    }

    @Test
    fun `message rapide - un autre message, un autre SOS ou le premier appui passent tout de suite`() {
        val notes = listOf(note("n1", "sosA"))
        assertNull("premier appui : aucun doublon", SosExtras.recentQuick(emptyList(), "sosA", "lost", now))
        assertNull("autre message rapide", SosExtras.recentQuick(notes, "sosA", "danger", now + 1_000))
        assertNull("autre SOS", SosExtras.recentQuick(notes, "sosB", "lost", now + 1_000))
        assertNull("texte libre jamais confondu", SosExtras.recentQuick(listOf(SosExtras.Note("t", "sosA", null, "lost", now)), "sosA", "lost", now))
    }

    @Test
    fun `message rapide - horloge reculée - le doublon reste vu, le plus récent est rendu`() {
        val notes = listOf(note("n1", "sosA", at = now), note("n2", "sosA", at = now + 40_000, state = SosExtras.State.SENT))
        assertEquals("n2", SosExtras.recentQuick(notes, "sosA", "lost", now + 41_000)?.id)
        assertEquals("horloge reculée de 5 s", "n1", SosExtras.recentQuick(listOf(notes[0]), "sosA", "lost", now - 5_000)?.id)
        // Le retour affiché sur le bouton suit l'état réel du message (en cours, puis envoyé).
        assertEquals(SosExtras.State.SENT, SosExtras.recentQuick(notes, "sosA", "lost", now + 41_000)?.state)
    }
}
