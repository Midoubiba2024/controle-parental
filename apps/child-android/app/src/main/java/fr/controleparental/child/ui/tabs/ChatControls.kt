package fr.controleparental.child.ui.tabs

import android.app.DatePickerDialog
import androidx.compose.foundation.BorderStroke
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import fr.controleparental.child.R
import fr.controleparental.child.attention.MessageReader
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.model.*
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import java.time.LocalDate

/** Les menus conservent uniquement des identifiants. Le texte vient toujours du fil relu. */
internal class ChatControls {
    var menu by mutableStateOf(false)
    var message by mutableStateOf<String?>(null)
    var reply by mutableStateOf<String?>(null)
    var selection by mutableStateOf<Set<String>?>(null)
    var confirm by mutableStateOf<HideMessages?>(null)
    var filter by mutableStateOf<ChatFilter?>(null)
    var jump by mutableStateOf<String?>(null)
    var emoji by mutableStateOf(false)

    fun toggle(id: String) {
        val ids = selection ?: return
        selection = if (id in ids) ids - id else ids + id
    }

    fun search(value: ChatFilter) {
        menu = false
        emoji = false
        filter = value
    }

    fun reveal(id: String) {
        filter = null
        jump = id
    }
}

/** Garde la réponse en cours, le filtre, la sélection et la confirmation à la rotation. */
internal val ChatControlsSaver: Saver<ChatControls, Any> = listSaver<ChatControls, Any?>(
    save = { s ->
        listOf(
            s.reply,
            s.filter != null,
            s.filter?.query,
            s.filter?.unread ?: false,
            s.filter?.files ?: false,
            s.filter?.from?.toString(),
            s.filter?.until?.toString(),
            s.selection?.let { ArrayList(it) },
            s.emoji,
            when (val c = s.confirm) {
                is HideMessages.Until -> "U:${c.createdAt}"
                is HideMessages.Selected -> "S:${c.ids.joinToString(",")}"
                null -> null
            },
        )
    },
    restore = { raw ->
        ChatControls().apply {
            reply = raw.getOrNull(0) as? String
            if (raw.getOrNull(1) == true) {
                filter = ChatFilter(
                    query = (raw.getOrNull(2) as? String).orEmpty(),
                    unread = raw.getOrNull(3) == true,
                    files = raw.getOrNull(4) == true,
                    from = (raw.getOrNull(5) as? String)?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
                    until = (raw.getOrNull(6) as? String)?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
                )
            }
            @Suppress("UNCHECKED_CAST")
            selection = (raw.getOrNull(7) as? List<String>)?.toSet()
            emoji = raw.getOrNull(8) == true
            val conf = raw.getOrNull(9) as? String
            confirm = when {
                conf == null -> null
                conf.startsWith("U:") -> HideMessages.Until(conf.removePrefix("U:"))
                conf.startsWith("S:") -> HideMessages.Selected(conf.removePrefix("S:").split(",").filter(String::isNotBlank).toSet())
                else -> null
            }
        }
    },
)

@Composable
internal fun ChatHeader(chat: ChatUi, state: ChatControls, results: Int) {
    val c = ChildThemeColors.current
    val filter = state.filter
    val selection = state.selection
    val large = LocalDensity.current.fontScale > 1.4f
    Surface(color = if (selection == null) MaterialTheme.colorScheme.surface else c.brandSoft) {
        if (filter != null) {
            LocalSearchBar(filter, results, chat.items.size, { state.filter = it })
        } else Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (selection != null) {
                IconButton({ state.selection = null }) { Icon(ChildIcons.Close, stringResource(R.string.chat_close)) }
                Text(if (c.young) stringResource(R.string.chat_selected, selection.size)
                    else pluralStringResource(R.plurals.chat_selected_messages, selection.size, selection.size),
                    Modifier.weight(1f), style = MaterialTheme.typography.labelMedium)
                if (!c.young) TextButton({ state.selection = chat.items.map { it.id }.toSet() }) {
                    Text(stringResource(R.string.chat_all), style = MaterialTheme.typography.labelSmall)
                }
            } else {
                if (!large) {
                    Surface(color = c.brandSoft, shape = CircleShape) {
                        Text(stringResource(R.string.chat_family), Modifier.padding(7.dp), fontSize = 22.sp)
                    }
                    Spacer(Modifier.width(8.dp))
                }
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.chat_parents), style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.semantics { heading() })
                    if (!c.young && !large) Text(stringResource(R.string.chat_private), style = MaterialTheme.typography.bodySmall)
                }
                if (!c.young) {
                    IconButton({ state.search(ChatFilter()) }) { Icon(ChildIcons.Search, stringResource(R.string.chat_search)) }
                    IconButton({ state.search(ChatFilter()) }) { Icon(ChildIcons.Calendar, stringResource(R.string.chat_period)) }
                }
                if (c.young) {
                    FilledTonalButton({ state.menu = true }, shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.filledTonalButtonColors(containerColor = c.brandSoft, contentColor = c.brandDark),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 2.dp)) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(ChildIcons.More, null)
                            Text(stringResource(R.string.chat_more), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                } else IconButton({ state.menu = true }) { Icon(ChildIcons.More, stringResource(R.string.chat_more)) }
            }
        }
    }
}

@Composable
private fun LocalSearchBar(filter: ChatFilter, results: Int, total: Int, update: (ChatFilter?) -> Unit) {
    val context = LocalContext.current
    val today = LocalDate.now()
    fun date(start: LocalDate, chosen: (LocalDate) -> Unit) {
        DatePickerDialog(context, { _, y, m, d -> chosen(LocalDate.of(y, m + 1, d)) },
            start.year, start.monthValue - 1, start.dayOfMonth).show()
    }
    Column(Modifier.fillMaxWidth().heightIn(max = 200.dp).verticalScroll(rememberScrollState()).padding(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton({ update(null) }) { Icon(ChildIcons.Close, stringResource(R.string.chat_close)) }
            OutlinedTextField(filter.query, { update(filter.copy(query = it)) }, Modifier.weight(1f),
                singleLine = true, shape = CircleShape, leadingIcon = { Icon(ChildIcons.Search, null) },
                label = { Text(stringResource(R.string.chat_search)) })
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            for ((days, label) in listOf(1 to R.string.chat_day, 7 to R.string.chat_week, 30 to R.string.chat_month, 0 to R.string.chat_any)) {
                val from = if (days == 0) null else today.minusDays(days - 1L)
                FilterChip(filter.from == from && filter.until == null, { update(filter.copy(from = from, until = null)) },
                    { Text(stringResource(label), style = MaterialTheme.typography.labelSmall) }, shape = CircleShape)
            }
            FilterChip(filter.until != null, {
                date(filter.from ?: today) { first ->
                    date(filter.until ?: today) { last ->
                        update(filter.copy(from = minOf(first, last), until = maxOf(first, last)))
                    }
                }
            }, { Text(stringResource(R.string.chat_dates)) })
            FilterChip(filter.unread, { update(filter.copy(unread = !filter.unread)) }, { Text(stringResource(R.string.chat_unread)) })
            FilterChip(filter.files, { update(filter.copy(files = !filter.files)) }, { Text(stringResource(R.string.chat_files)) })
        }
        Text(stringResource(R.string.chat_results, results, total), Modifier.align(Alignment.CenterHorizontally)
            .semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.labelSmall)
    }
}

/** Une action d'un menu : grosse cible, dessin et mot. */
@Composable
internal fun MenuAction(label: Int, icon: ImageVector, danger: Boolean = false, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    Surface(onClick = onClick, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        color = if (danger) c.sosSoft else c.brandSoft,
        contentColor = if (danger) c.sosSoftInk else c.brandDark) {
        Row(Modifier.heightIn(min = if (c.young) 60.dp else 48.dp).padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null)
            Spacer(Modifier.width(14.dp))
            Text(stringResource(label),
                style = if (c.young) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelMedium)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChatMenus(chat: ChatUi, state: ChatControls, actions: ChildActions) {
    val c = ChildThemeColors.current
    val young = c.young
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    if (state.menu) ChatSheet({ state.menu = false }) {
        SheetTitle(if (young) R.string.chat_more else R.string.chat_menu_title)
        if (young) {
            MenuAction(R.string.chat_search, ChildIcons.Search) { state.search(ChatFilter()) }
            MenuAction(R.string.chat_period, ChildIcons.Calendar) { state.search(ChatFilter()) }
        }
        MenuAction(R.string.chat_unread, ChildIcons.Message) { state.search(ChatFilter(unread = true)) }
        if (!young) MenuAction(R.string.chat_period_range, ChildIcons.Calendar) { state.search(ChatFilter()) }
        MenuAction(R.string.chat_files, ChildIcons.Picture) { state.search(ChatFilter(files = true)) }
        if (chat.modern && chat.items.isNotEmpty()) {
            MenuAction(if (young) R.string.chat_select else R.string.chat_select_many, ChildIcons.SelectBox) {
                state.menu = false
                state.selection = emptySet()
            }
            MenuAction(if (young) R.string.chat_delete_all else R.string.chat_delete_history, ChildIcons.Trash, true) {
                state.menu = false
                // Figer la borne au moment où le dialogue s'ouvre, avant toute nouvelle arrivée.
                state.confirm = HideMessages.Until(chat.items.first().createdAt)
            }
        }
    }
    val m = chat.items.find { it.id == state.message }
    if (m != null) ChatSheet({ state.message = null }) {
        MessagePreview(m)
        if (chat.modern) {
            Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp), color = c.neutralBg) {
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                    for (emoji in stringArrayResource(R.array.chat_reactions)) {
                        val mine = m.reactions.any { it.mine && it.emoji == emoji }
                        val label = stringResource(if (mine) R.string.chat_remove_reaction else R.string.chat_react, emoji)
                        IconToggleButton(mine, {
                            actions.react(m.id, if (mine) null else emoji)
                            state.message = null
                        }, enabled = !chat.changing && !chat.sending) {
                            Text(emoji, Modifier.clearAndSetSemantics { contentDescription = label }, fontSize = if (young) 25.sp else 21.sp)
                        }
                    }
                }
            }
            MenuAction(if (young) R.string.chat_reply else R.string.chat_reply_to, ChildIcons.Reply) {
                state.reply = m.id
                state.message = null
            }
        }
        val words = !captionOnly(m)
        if (!young && words) MenuAction(R.string.chat_copy, ChildIcons.Copy) {
            clipboard.setText(AnnotatedString(m.body))
            state.message = null
        }
        val reading by MessageReader.state.collectAsState()
        if (words) MenuAction(MessageReader.labelRes(reading.of(m.id)), ChildIcons.Speaker) {
            MessageReader.toggle(context, m.id, m.body)
            state.message = null
        }
        if (chat.modern) {
            if (young) MenuAction(R.string.chat_delete, ChildIcons.Trash) {
                state.confirm = HideMessages.Selected(setOf(m.id))
                state.message = null
            }
            MenuAction(if (young) R.string.chat_select else R.string.chat_select_many, ChildIcons.SelectBox) {
                state.selection = setOf(m.id)
                state.message = null
            }
            if (!young) MenuAction(R.string.chat_delete_mine, ChildIcons.Trash, true) {
                state.confirm = HideMessages.Selected(setOf(m.id))
                state.message = null
            }
        }
    }
    state.confirm?.let { ConfirmHide(it, chat, state, actions) }
}

@Composable
internal fun SheetTitle(label: Int) {
    Text(stringResource(label), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

/** Le message concerné, rappelé en haut du menu et de la confirmation. */
@Composable
private fun MessagePreview(m: ChatMessageUi) {
    val c = ChildThemeColors.current
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = c.neutralBg, contentColor = c.neutralInk) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
            Text(m.body, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            val author = stringResource(if (m.mine) R.string.messages_author_me else R.string.chat_parents)
            val time = m.sentWhen?.let { UiText.TimeOfDay(it.minuteOfDay).text() }
            Text(if (time == null) author else stringResource(R.string.messages_meta, author, time),
                style = MaterialTheme.typography.labelSmall)
        }
    }
}

/** La confirmation de la maquette : ce qui part du téléphone, et ce que les parents gardent. */
@Composable
private fun ConfirmHide(target: HideMessages, chat: ChatUi, state: ChatControls, actions: ChildActions) {
    val c = ChildThemeColors.current
    val young = c.young
    val ids = (target as? HideMessages.Selected)?.ids
    val one = ids?.size == 1
    Dialog({ state.confirm = null }) {
        Surface(shape = RoundedCornerShape(24.dp)) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(when {
                    ids == null -> stringResource(R.string.chat_confirm_all)
                    one -> stringResource(R.string.chat_confirm_one)
                    else -> stringResource(R.string.chat_confirm_many, ids.size)
                }, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
                if (one) chat.items.find { it.id == ids?.first() }?.let { MessagePreview(it) }
                Surface(color = c.warningBg, contentColor = c.warningInk, shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(2.dp, c.warningInk)) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        WarningLine(ChildIcons.Smartphone, ChildIcons.Close, c.sos, c.onSos, stringResource(when {
                            ids == null -> R.string.chat_warning_all
                            one -> R.string.chat_warning
                            else -> R.string.chat_warning_many
                        }))
                        WarningLine(ChildIcons.People, ChildIcons.Check, c.success, c.onSuccess,
                            stringResource(R.string.chat_warning_copy))
                    }
                }
                OutlinedButton({ state.confirm = null }, Modifier.fillMaxWidth().heightIn(min = if (young) 56.dp else 48.dp)) {
                    Text(stringResource(when {
                        !young -> R.string.chat_cancel
                        one -> R.string.chat_keep
                        else -> R.string.chat_keep_many
                    }))
                }
                Button({ state.confirm = null; actions.hideMessages(target) },
                    Modifier.fillMaxWidth().heightIn(min = if (young) 56.dp else 48.dp),
                    enabled = !chat.changing && !chat.sending && chat.modern,
                    colors = ButtonDefaults.buttonColors(containerColor = c.sos, contentColor = c.onSos)) {
                    Icon(ChildIcons.Trash, null, Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(when {
                        young -> stringResource(R.string.chat_confirm)
                        ids == null -> stringResource(R.string.chat_delete_all)
                        one -> stringResource(R.string.chat_delete)
                        else -> pluralStringResource(R.plurals.chat_delete_selected, ids.size, ids.size)
                    })
                }
            }
        }
    }
}

@Composable
private fun WarningLine(icon: ImageVector, badge: ImageVector, badgeColor: Color, onBadge: Color, line: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp)) {
            Surface(Modifier.size(44.dp), shape = CircleShape, color = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface) {
                Box(contentAlignment = Alignment.Center) { Icon(icon, null) }
            }
            Surface(Modifier.size(20.dp).align(Alignment.BottomEnd), shape = CircleShape, color = badgeColor, contentColor = onBadge) {
                Box(contentAlignment = Alignment.Center) { Icon(badge, null, Modifier.size(13.dp)) }
            }
        }
        Spacer(Modifier.width(12.dp))
        // En capitales à l'écran seulement : TalkBack lit la phrase normale.
        Text(line.uppercase(LocalConfiguration.current.locales[0]),
            Modifier.weight(1f).clearAndSetSemantics { text = AnnotatedString(line) },
            style = MaterialTheme.typography.titleSmall)
    }
}
