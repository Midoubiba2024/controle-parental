package fr.controleparental.child.ui

import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.enforce.hideArguments
import fr.controleparental.child.ui.model.*
import kotlinx.coroutines.runBlocking
import java.time.LocalDate
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class ChatContractTest {
    private val raw = "2027-01-02T23:30:01.123456+00:00"
    private val last = ChatMessageUi("m1", "À samedi", false, ParentMessages.epochMs(raw)!!, false, createdAt = raw)

    @Test fun `tout effacer conserve le texte serveur et une arrivée une microseconde plus tard`() {
        val scope = HideMessages.Until(last.createdAt)
        val args = hideArguments(scope)
        assertEquals(raw, args.getString("p_until"))
        assertFalse(args.has("p_ids"))
        val next = last.copy(id = "m2", createdAt = raw.replace("456", "457"), replyTo = last.id, quote = Quote(last.body, false))
        val chat = ChatUi(Conversation.combine(listOf(last), listOf(next)))
        assertEquals(next, chat.items.first())
        val after = chat.without(scope)
        assertEquals("m2", after.items.single().id)
        assertNull(after.items.single().quote)
        assertEquals(1, after.unread)
    }

    @Test fun `la sélection masque aussi la citation et retire le dernier message de l’accueil`() {
        val reply = last.copy(id = "m2", mine = true, replyTo = last.id, quote = Quote(last.body, false))
        val scope = HideMessages.Selected(setOf("m1"))
        assertFalse(hideArguments(scope).has("p_until"))
        assertEquals("m1", hideArguments(scope).getJSONArray("p_ids").getString(0))
        val after = ChatUi(listOf(reply, last)).without(scope)
        assertNull(after.lastFromParents)
        assertNull(after.items.single().quote)
        assertEquals(last.id, after.items.single().replyTo)
    }

    @Test fun `le filtre est local et suit le calendrier du téléphone même à minuit`() {
        val zone = ZoneId.of("Europe/Paris")
        val day = LocalDate.of(2027, 1, 3)
        val filter = ChatFilter("SAMEDI", unread = true, from = day, until = day)
        assertTrue(filter.matches(last, emptySet(), zone))
        assertFalse(filter.matches(last, emptySet(), ZoneId.of("UTC")))
        assertFalse(filter.matches(last.copy(mine = true), emptySet(), zone))
        assertFalse(filter.matches(last.copy(read = true), emptySet(), zone))
        assertTrue(filter.matches(last.copy(read = true), setOf(last.id), zone))
        assertFalse(filter.copy(files = true).matches(last, emptySet(), zone))
    }

    @Test fun `trois pages restent disponibles sans doublon`() {
        val pages = (0..119).map { last.copy(id = it.toString().padStart(3, '0')) }
        val items = Conversation.combine(pages.take(60), pages.drop(50))
        assertEquals(120, items.size)
        assertEquals("119", items.first().id)
        assertEquals("000", items.last().id)
    }

    @Test fun `les mêmes groupes et les mêmes émojis dans le même ordre que le parent`() {
        val parent = RepoFiles.text("apps/parent-web/src/lib/emojiData.ts")
        val groups = Regex("""group\("([^"]+)", "([^"]+)"\)""").findAll(parent).toList()
        assertTrue(groups.isNotEmpty())
        fun android(name: String) = RepoFiles.androidArray("strings_messages.xml", "chat_emoji_$name")
        assertEquals(groups.map { it.groupValues[1] }, android("groups"))
        assertEquals(groups.map { it.groupValues[2].replace("\\uFE0F", "\uFE0F").split(" ") },
            android("data").map { it.split(" ") })
        assertEquals(groups.size, android("labels").size)
    }

    @Test fun `en lecture moderne, la citation serveur fait foi même si l'ancien message reste en mémoire`() {
        val replyWithoutQuote = last.copy(id = "m2", mine = true, replyTo = last.id, quote = null)
        val replyWithQuote = replyWithoutQuote.copy(quote = Quote(last.body, false))
        assertNull(Conversation.quoteBody(replyWithoutQuote, listOf(replyWithoutQuote, last), modern = true))
        assertEquals(last.body, Conversation.quoteBody(replyWithQuote, listOf(replyWithQuote), modern = true))
        assertEquals(last.body, Conversation.quoteBody(replyWithoutQuote, listOf(replyWithoutQuote, last), modern = false))
    }

    @Test fun `revalidation au-delà de 50 messages - au plus une fois par minute, jamais toutes les 5 s`() {
        assertFalse(Conversation.shouldRevalidateOlder(olderCount = 0, lastRevalidatedAtMs = 0L, nowMs = 100_000L))
        assertTrue(Conversation.shouldRevalidateOlder(olderCount = 12, lastRevalidatedAtMs = 0L, nowMs = 10_000L))
        assertFalse(Conversation.shouldRevalidateOlder(olderCount = 12, lastRevalidatedAtMs = 10_000L, nowMs = 15_000L))
        assertFalse(Conversation.shouldRevalidateOlder(olderCount = 12, lastRevalidatedAtMs = 10_000L, nowMs = 69_999L))
        assertTrue(Conversation.shouldRevalidateOlder(olderCount = 12, lastRevalidatedAtMs = 10_000L, nowMs = 70_000L))
    }

    @Test fun `ancien serveur reconnu uniquement aux codes PostgREST explicites et réinitialisé au retour moderne`() {
        assertFalse(Conversation.isMissingTableError("http_404"))
        assertFalse(Conversation.isMissingTableError("auth_http_404:PGRST205"))
        assertTrue(Conversation.isMissingTableError("http_404:PGRST205"))
        assertTrue(Conversation.isMissingTableError("http_404:42P01"))

        assertFalse(Conversation.isMissingRpcError("http_404"))
        assertFalse(Conversation.isMissingRpcError("auth_http_404:PGRST202"))
        assertTrue(Conversation.isMissingRpcError("http_404:PGRST202"))
        assertTrue(Conversation.isMissingRpcError("http_404:42883"))

        assertFalse(Conversation.isMissingColumnError("http_400"))
        assertTrue(Conversation.isMissingColumnError("http_400:PGRST204"))
        assertTrue(Conversation.isMissingColumnError("http_400:42703"))

        assertFalse(Conversation.nextLegacy(currentLegacy = true, pageModern = true))
        assertTrue(Conversation.nextLegacy(currentLegacy = true, pageModern = false))
    }

    @Test fun `une fonction absente reste indisponible après relecture des colonnes`() {
        assertTrue(Conversation.nextLegacy(currentLegacy = true, pageModern = true, missingRpc = true))
    }

    @Test fun `relecture des anciennes pages - une citation masquée ailleurs disparaît aussi hors de la page`() {
        val reply = last.copy(id = "r", replyTo = "ancien", quote = Quote("Bonjour", false))
        val slice = listOf(reply, last)
        assertEquals(setOf("r", "m1", "ancien"), Conversation.idsToCheck(slice).toSet())
        assertEquals(slice, Conversation.revalidated(slice, setOf("r", "m1", "ancien")))
        assertEquals(listOf(reply.copy(quote = null)), Conversation.revalidated(slice, setOf("r")))
    }

    @Test fun `ouverture au-delà de 50 non lus, arrêt à la première page contenant un message déjà lu`() = runBlocking {
        val recent = (100 downTo 51).map { last.copy(id = "m$it", mine = it == 51) }
        val older = (50 downTo 1).map { last.copy(id = "m$it", read = it < 42) }
        val cursors = mutableListOf<String?>()
        val page = requireNotNull(Conversation.openingPage { cursor ->
            cursors += cursor?.id
            when (cursor?.id) {
                null -> ChatPage(recent, more = true, modern = true)
                "m51" -> ChatPage(older, more = true, modern = true)
                else -> error("Le reste doit attendre une demande de Léa")
            }
        })
        assertEquals(listOf(null, "m51"), cursors)
        assertTrue(page.more)
        assertEquals("m42", page.items.last { !it.mine && !it.read }.id)
        assertEquals("m1", page.items.last().id)
        assertNull(Conversation.openingPage { cursor ->
            if (cursor == null) ChatPage(recent, more = true, modern = true) else null
        })
    }

    @Test fun `messages disparus détectés sans confondre avec la tranche ancienne non relue à l'ouverture`() {
        val m3 = last.copy(id = "m3", createdAt = "2027-01-02T23:33:00+00:00")
        val m2 = last.copy(id = "m2", createdAt = "2027-01-02T23:32:00+00:00")
        val m1 = last.copy(id = "m1", createdAt = "2027-01-02T23:31:00+00:00")
        val m0 = last.copy(id = "m0", createdAt = "2027-01-02T23:30:00+00:00")
        val page = ChatPage(items = listOf(m3, m1), more = true, modern = true)
        val before = listOf(m3, m2, m1, m0)
        // À l'ouverture, m0 est hors de la page 1 (non relu) mais m2 était dans la fenêtre et a disparu.
        assertEquals(listOf("m2"), Conversation.disappeared(before, listOf(m3, m1), page, older = false, opening = true).map { it.id })
        // Lors d'une revalidation qui ne renvoie plus m0, m0 est bien signalé disparu.
        assertEquals(listOf("m2", "m0"), Conversation.disappeared(before, listOf(m3, m1), page, older = false, opening = false, revalidatedOlderIds = emptySet()).map { it.id })
    }

    @Test fun `actionError reste affiché au moins 8 s sauf si des messages ont disparu`() {
        val err = 42
        assertNull(Conversation.actionErrorAfterRead(null, 1_000L, 2_000L, disappeared = false))
        assertEquals(err, Conversation.actionErrorAfterRead(err, 1_000L, 1_500L, disappeared = false))
        assertEquals(err, Conversation.actionErrorAfterRead(err, 1_000L, 8_999L, disappeared = false))
        assertNull(Conversation.actionErrorAfterRead(err, 1_000L, 9_000L, disappeared = false))
        assertNull(Conversation.actionErrorAfterRead(err, 1_000L, 1_100L, disappeared = true))
    }
}
