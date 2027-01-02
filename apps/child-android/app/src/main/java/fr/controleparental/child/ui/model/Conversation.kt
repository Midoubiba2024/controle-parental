package fr.controleparental.child.ui.model

import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.data.PostgrestErrors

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
    /** Horodatage PostgREST intact, notamment pour messages_hide_for_child. */
    val createdAt: String = ParentMessages.iso(sentAtMs),
    val replyTo: String? = null,
    val quote: Quote? = null,
    val reactions: List<ChatReaction> = emptyList(),
    val sourceCommandId: String? = null,
    val attachments: List<MessageAttachments.AttachmentUi> = emptyList(),
)

data class Quote(val body: String, val mine: Boolean)
data class ChatReaction(val emoji: String, val mine: Boolean)

sealed interface HideMessages {
    data class Selected(val ids: Set<String>) : HideMessages
    data class Until(val createdAt: String) : HideMessages

    fun includes(message: ChatMessageUi): Boolean = when (this) {
        is Selected -> message.id in ids
        is Until -> java.time.OffsetDateTime.parse(message.createdAt).toInstant() <=
            java.time.OffsetDateTime.parse(createdAt).toInstant()
    }
}

data class ChatFilter(
    val query: String = "",
    val unread: Boolean = false,
    val files: Boolean = false,
    val from: java.time.LocalDate? = null,
    val until: java.time.LocalDate? = null,
) {
    fun matches(m: ChatMessageUi, openedUnread: Set<String>, zone: java.time.ZoneId): Boolean {
        if (unread && (m.mine || (m.read && m.id !in openedUnread))) return false
        if (files && m.attachments.none { !it.expired }) return false
        val day = java.time.Instant.ofEpochMilli(m.sentAtMs).atZone(zone).toLocalDate()
        if (from != null && day < from || until != null && day > until) return false
        val word = query.trim()
        return m.body.contains(word, ignoreCase = true) ||
            m.attachments.any { it.fileName.contains(word, ignoreCase = true) }
    }
}

data class ChatPage(val items: List<ChatMessageUi>, val more: Boolean, val modern: Boolean)

/** État de l'onglet. [items] : du plus récent au plus ancien. */
data class ChatUi(
    val items: List<ChatMessageUi> = emptyList(),
    val more: Boolean = false,
    val loadingOlder: Boolean = false,
    val modern: Boolean = false,
    val changing: Boolean = false,
    val actionError: Int? = null,
    val hideCount: Int = 0,
    val invalidReply: Boolean = false,
    val openedUnread: Set<String> = emptySet(),
    /** Position à rejoindre une seule fois après la relecture à l'ouverture de l'onglet. */
    val firstAtOpening: String? = null,
    val loaded: Boolean = false,
    /** Dernière lecture impossible (hors ligne) : on le dit, l'affichage reste. */
    val offline: Boolean = false,
    val sending: Boolean = false,
    val sendFailed: Boolean = false,
    /** Dernier message bien parti (vide le champ s'il n'a pas changé) et nombre d'envois réussis. */
    val sentText: String? = null,
    val sentCount: Int = 0,
) {
    fun without(scope: HideMessages): ChatUi {
        val remaining = items.filterNot(scope::includes)
        val removed = (items - remaining.toSet()).map { it.id }.toSet()
        return copy(
            items = remaining.map { if (it.replyTo?.let(removed::contains) == true || scope is HideMessages.Until) it.copy(quote = null) else it },
            openedUnread = openedUnread - removed, sentText = null, hideCount = hideCount + 1,
        )
    }

    val unread: Int get() = items.count { !it.mine && !it.read }

    /** Montré en grand, tout en haut : le dernier message d'un parent. */
    val lastFromParents: ChatMessageUi? get() = items.firstOrNull { !it.mine }

    /** Le reste de la conversation, du plus récent au plus ancien. */
    val others: List<ChatMessageUi> get() = lastFromParents.let { last -> items.filter { it !== last } }
}

object Conversation {
    const val MAX_SHOWN = 50
    const val MAX_TEXT = 500
    const val REVALIDATE_OLDER_MS = 60_000L
    const val ERROR_MIN_SHOW_MS = 8_000L

    /**
     * Erreur d'action à garder après une lecture réussie : effacée seulement si des messages
     * ont réellement disparu (masquage abouti malgré la coupure), ou si elle est affichée
     * depuis au moins [ERROR_MIN_SHOW_MS].
     */
    fun actionErrorAfterRead(
        currentError: Int?,
        errorShownAtMs: Long,
        nowMs: Long,
        disappeared: Boolean,
    ): Int? {
        if (currentError == null) return null
        if (disappeared || (errorShownAtMs > 0L && nowMs - errorShownAtMs >= ERROR_MIN_SHOW_MS)) return null
        return currentError
    }

    /** Fil et messages venus d'une commande, sans doublon, du plus récent au plus ancien. */
    fun merge(thread: List<ChatMessageUi>, commands: List<ChatMessageUi>): List<ChatMessageUi> =
        combine(thread, commands).take(MAX_SHOWN)

    /** Le tri utilise les microsecondes et un second critère stable, comme la requête. */
    fun combine(a: List<ChatMessageUi>, b: List<ChatMessageUi>) =
        (a + b).distinctBy { it.id }.sortedWith(
            compareByDescending<ChatMessageUi> { java.time.OffsetDateTime.parse(it.createdAt).toInstant() }
                .thenByDescending { it.id },
        )

    /** En lecture moderne, la citation résolue côté serveur ([ChatMessageUi.quote]) fait foi. */
    fun quoteBody(message: ChatMessageUi, items: List<ChatMessageUi>, modern: Boolean): String? =
        if (modern) message.quote?.body else items.find { it.id == message.replyTo }?.body ?: message.quote?.body

    /**
     * À l'ouverture seule, remonter la suite des non-lus jusqu'à retrouver un message
     * déjà lu des parents. Les envois de l'enfant n'interrompent pas cette suite.
     * Le curseur est celui du fil ordinaire, aucun filtre « non lu » ne sort du téléphone.
     */
    suspend fun openingPage(fetch: suspend (ChatMessageUi?) -> ChatPage?): ChatPage? {
        var page = fetch(null) ?: return null
        val items = page.items.toMutableList()
        var modern = page.modern
        while (page.more && page.items.none { !it.mine && it.read }) {
            val cursor = page.items.lastOrNull() ?: return null
            page = fetch(cursor) ?: return null
            if (page.items.any { it.id == cursor.id }) return null
            items.addAll(page.items)
            modern = modern && page.modern
        }
        return ChatPage(items, page.more, modern)
    }

    /** Vérifier aussi les cibles des citations, même au-delà de la dernière page chargée. */
    fun idsToCheck(slice: List<ChatMessageUi>): List<String> =
        (slice.map { it.id } + slice.mapNotNull { if (it.quote != null) it.replyTo else null }).distinct()

    fun revalidated(slice: List<ChatMessageUi>, alive: Set<String>): List<ChatMessageUi> =
        slice.filter { it.id in alive }.map { m ->
            if (m.replyTo != null && m.replyTo !in alive) m.copy(quote = null) else m
        }

    /** Tranche plus ancienne que la page relue, conservée en mémoire entre deux revalidations. */
    fun olderSlice(items: List<ChatMessageUi>, page: ChatPage, opening: Boolean): List<ChatMessageUi> {
        if (opening || !page.more || page.items.isEmpty()) return emptyList()
        val end = page.items.last()
        val endAt = java.time.OffsetDateTime.parse(end.createdAt).toInstant()
        return items.dropWhile { old ->
            val time = java.time.OffsetDateTime.parse(old.createdAt).toInstant().compareTo(endAt)
            time > 0 || (time == 0 && old.id >= end.id)
        }
    }

    /** Vrai si les messages au-delà des 50 plus récents doivent être revalidés (au plus une fois par minute). */
    fun shouldRevalidateOlder(olderCount: Int, lastRevalidatedAtMs: Long, nowMs: Long): Boolean =
        olderCount > 0 && (lastRevalidatedAtMs == 0L || nowMs - lastRevalidatedAtMs >= REVALIDATE_OLDER_MS)

    /** Messages présents avant la lecture et disparus du serveur (hors tranche ancienne simplement non relue). */
    fun disappeared(
        before: List<ChatMessageUi>,
        after: List<ChatMessageUi>,
        page: ChatPage,
        older: Boolean,
        opening: Boolean,
        revalidatedOlderIds: Set<String>? = null,
    ): List<ChatMessageUi> {
        if (older || before.isEmpty()) return emptyList()
        val kept = after.map { it.id }.toSet()
        if (!page.more || page.items.isEmpty()) return before.filter { it.id !in kept }
        val end = page.items.last()
        val endAt = java.time.OffsetDateTime.parse(end.createdAt).toInstant()
        return before.filter { old ->
            if (old.id in kept) return@filter false
            val time = java.time.OffsetDateTime.parse(old.createdAt).toInstant().compareTo(endAt)
            val inPageWindow = time > 0 || (time == 0 && old.id >= end.id)
            inPageWindow || (!opening && revalidatedOlderIds != null && old.id !in revalidatedOlderIds)
        }
    }

    /** Codes PostgREST explicites d'un serveur antérieur à 0121 (jamais un simple HTTP 404 de proxy). */
    fun isMissingTableError(code: String?): Boolean =
        code != null && PostgrestErrors.pgCode(code) in setOf("PGRST205", "42P01")

    fun isMissingRpcError(code: String?): Boolean =
        code != null && PostgrestErrors.pgCode(code) in setOf("PGRST202", "42883")

    fun isMissingColumnError(code: String?): Boolean =
        code != null && PostgrestErrors.pgCode(code) in setOf("PGRST204", "42703")

    /** Relire les colonnes ne prouve pas qu'une fonction absente est désormais disponible. */
    fun nextLegacy(currentLegacy: Boolean, pageModern: Boolean, missingRpc: Boolean = false): Boolean =
        missingRpc || (currentLegacy && !pageModern)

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
