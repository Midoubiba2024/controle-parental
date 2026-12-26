package fr.controleparental.child.ui

import fr.controleparental.child.ui.model.ChatMessageUi
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.Conversation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Onglet « Messages » : ordre du fil, message mis en grand, pastille, texte à envoyer. */
class ConversationTest {
    private fun m(id: String, at: Long, mine: Boolean = false, read: Boolean = true) = ChatMessageUi(id, "texte $id", mine, at, read)

    @Test fun `le fil et les messages en grand forment une seule conversation, la plus récente d'abord`() {
        val fil = listOf(m("a", 10), m("b", 30, mine = true))
        assertEquals(listOf("b", "commande", "a"), Conversation.merge(fil, listOf(m("commande", 20), m("a", 10))).map { it.id })
    }

    @Test fun `au plus cinquante messages, les plus récents`() {
        val tous = Conversation.merge((1L..80L).map { m("$it", it) }, emptyList())
        assertEquals(Conversation.MAX_SHOWN, tous.size)
        assertEquals("80", tous.first().id)
    }

    @Test fun `le dernier message des parents est en grand, même si l'enfant a répondu depuis`() {
        val chat = ChatUi(listOf(m("réponse", 30, mine = true), m("dernier", 20), m("avant", 10)))
        assertEquals("dernier", chat.lastFromParents?.id)
        assertEquals(listOf("réponse", "avant"), chat.others.map { it.id })
        assertNull(ChatUi(listOf(m("réponse", 30, mine = true))).lastFromParents)
    }

    @Test fun `la pastille ne compte que les messages des parents pas encore ouverts`() {
        assertEquals(1, ChatUi(listOf(m("a", 3, mine = true, read = false), m("b", 2, read = false), m("c", 1))).unread)
    }

    @Test fun `rien ne part si le message est vide, et il est limité`() {
        assertNull(Conversation.clean("  \n "))
        assertEquals("ok", Conversation.clean(" ok "))
        assertEquals(Conversation.MAX_TEXT, Conversation.clean("a".repeat(900))?.length)
    }
}
