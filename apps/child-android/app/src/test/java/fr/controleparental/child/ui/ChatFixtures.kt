package fr.controleparental.child.ui

import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.ui.model.ChatMessageUi
import fr.controleparental.child.ui.model.ChatReaction
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.ParentMessages
import fr.controleparental.child.ui.model.Quote
import java.time.LocalDate
import java.time.ZoneId

/** Conversation fictive de Léa (famille DURAND) ; « aujourd'hui » est le samedi 2 janvier 2027. */
object ChatFixtures {
    private val AUJOURDHUI = LocalDate.of(2027, 1, 2)

    fun message(
        id: String, body: String, mine: Boolean = false, read: Boolean = true, yesterday: Boolean = false,
        minute: Int = 12 * 60, replyTo: String? = null, quote: Quote? = null, reactions: List<ChatReaction> = emptyList(),
        attachments: List<MessageAttachments.AttachmentUi> = emptyList(),
    ): ChatMessageUi {
        val date = if (yesterday) AUJOURDHUI.minusDays(1) else AUJOURDHUI
        val at = date.atStartOfDay(ZoneId.systemDefault()).plusMinutes(minute.toLong()).toInstant().toEpochMilli()
        val day = if (yesterday) ParentMessages.Day.YESTERDAY else ParentMessages.Day.TODAY
        return ChatMessageUi(
            id, body, mine, sentAtMs = at, read = read,
            sentWhen = ParentMessages.When(day, date.dayOfMonth, date.monthValue, minute),
            replyTo = replyTo, quote = quote, reactions = reactions, attachments = attachments,
        )
    }

    private fun file(id: String, message: String, kind: MessageAttachments.Kind, name: String, size: Long, sec: Int? = null) =
        MessageAttachments.AttachmentUi(id, message, kind, name, size, sec, "essai/$id", expired = false)

    /** Réponse citée, réaction, document et vocal ; deux messages des parents pas encore lus. Le plus récent d'abord. */
    val conversation = ChatUi(
        loaded = true, modern = true, more = true,
        items = listOf(
            message(
                "r1", "Je mets mes chaussures 👟", mine = true, read = false, minute = 17 * 60 + 41,
                replyTo = "p2", quote = Quote("On part dans dix minutes !", mine = false),
            ),
            message("p2", "On part dans dix minutes !", read = false, minute = 17 * 60 + 40),
            message(
                "v1", "Pièce jointe", read = false, minute = 16 * 60 + 58,
                attachments = listOf(file("a2", "v1", MessageAttachments.Kind.AUDIO, "vocal.m4a", 90_000, 12)),
            ),
            message(
                "e1", "Merci 👍", mine = true, yesterday = true, minute = 18 * 60 + 12,
                reactions = listOf(ChatReaction("❤️", mine = false)),
            ),
            message(
                "p1", "Voici le programme de samedi", yesterday = true, minute = 18 * 60 + 5,
                attachments = listOf(file("a1", "p1", MessageAttachments.Kind.DOCUMENT, "Programme samedi.pdf", 122_880)),
            ),
        ),
    )

    val vide = ChatUi(loaded = true, modern = true)
}
