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
    val attachments: List<MessageAttachments.AttachmentUi> = emptyList(),
)

/** État de l'onglet. [items] : du plus récent au plus ancien. */
data class ChatUi(
    val items: List<ChatMessageUi> = emptyList(),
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
        (thread + commands).distinctBy { it.id }.sortedByDescending { it.sentAtMs }.take(MAX_SHOWN)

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
