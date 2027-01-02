package fr.controleparental.child.ui

import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.enforce.hideArguments
import fr.controleparental.child.ui.model.*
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
}
