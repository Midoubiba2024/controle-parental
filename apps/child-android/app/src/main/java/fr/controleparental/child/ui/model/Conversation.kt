package fr.controleparental.child.ui.model

import fr.controleparental.child.data.MessageAttachments

/**
 * Onglet « Messages » : la conversation entre l'enfant et ses parents (table `messages`), et les
 * messages « En grand » ou « En petit » envoyés depuis « Règles d'accès » (commande `message`),
 * qui ne se retrouvaient nulle part une fois fermés. Logique PURE (ConversationTest).
 */
data class ChatMessageUi(
    val id: String,
    val body: String,
    /** Écrit par l'enfant ; sinon par un parent. */
    val mine: Boolean,
    val sentAtMs: Long,
    /** Message de l'enfant : un parent l'a ouvert. Message d'un parent : l'enfant l'a ouvert. */
    val read: Boolean,
    val sentWhen: ParentMessages.When? = null,
    /** Lot B3 : pièces jointes associées au message (images, courte vidéo, vocal, document). */
    val createdAt: String = ParentMessages.iso(sentAtMs),
    val sourceCommandId: String? = null,
    val attachments: List<MessageAttachments.AttachmentUi> = emptyList(),
)

data class ChatPage(val items: List<ChatMessageUi>, val more: Boolean, val modern: Boolean)

/** État de l'onglet. [items] : du plus récent au plus ancien. */
data class ChatUi(
    val items: List<ChatMessageUi> = emptyList(),
    val more: Boolean = false,
    val loadingOlder: Boolean = false,
    val modern: Boolean = false,
    val openedUnread: Set<String> = emptySet(),
    val loaded: Boolean = false,
    /** Dernière lecture impossible (hors ligne) : on le dit, l'affichage reste. */
    val offline: Boolean = false,
    val sending: Boolean = false,
    val sendFailed: Boolean = false,
    /** Dernier message bien parti (vide le champ s'il n'a pas changé) et nombre d'envois réussis. */
    val sentText: String? = null,
    val sentCount: Int = 0,
) {
    val unread: Int get() = items.count { !it.mine && !it.read }

    /** Montré en grand, tout en haut : le dernier message d'un parent. */
    val lastFromParents: ChatMessageUi? get() = items.firstOrNull { !it.mine }

    /** Le reste de la conversation, du plus récent au plus ancien. */
    val others: List<ChatMessageUi> get() = lastFromParents.let { last -> items.filter { it !== last } }
}

object Conversation {
    const val MAX_SHOWN = 50
    const val MAX_TEXT = 500

    /** Fil et messages venus d'une commande, sans doublon, du plus récent au plus ancien. */
    fun merge(thread: List<ChatMessageUi>, commands: List<ChatMessageUi>): List<ChatMessageUi> =
        combine(thread, commands).take(MAX_SHOWN)

    /** Le tri utilise les microsecondes et un second critère stable, comme la requête. */
    fun combine(a: List<ChatMessageUi>, b: List<ChatMessageUi>) =
        (a + b).distinctBy { it.id }.sortedWith(
            compareByDescending<ChatMessageUi> { java.time.OffsetDateTime.parse(it.createdAt).toInstant() }
                .thenByDescending { it.id },
        )

    /** Texte prêt à partir (sans jamais couper un émoji en deux) ; null : rien à envoyer. */
    fun clean(text: String): String? = safeTake(text.trim(), MAX_TEXT).takeIf { it.isNotEmpty() }

    /** Tronque à [maxChars] unités UTF-16 sans jamais laisser un demi-émoji (high surrogate isolé). */
    fun safeTake(text: String, maxChars: Int): String {
        if (text.length <= maxChars) return text
        var end = maxChars.coerceAtLeast(0)
        if (end > 0 && Character.isHighSurrogate(text[end - 1])) end--
        return text.substring(0, end)
    }
}
