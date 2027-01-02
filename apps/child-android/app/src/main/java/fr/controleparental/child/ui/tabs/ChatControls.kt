package fr.controleparental.child.ui.tabs

import android.app.DatePickerDialog
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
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
                Text(stringResource(R.string.chat_selected, selection.size), Modifier.weight(1f),
                    style = MaterialTheme.typography.labelMedium)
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

@Composable
private fun MenuAction(label: Int, danger: Boolean = false, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    Surface(onClick = onClick, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        color = if (danger) c.sosSoft else c.brandSoft,
        contentColor = if (danger) c.sosSoftInk else c.brandDark) {
        Text(stringResource(label), Modifier.padding(14.dp),
            style = if (c.young) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelMedium)
    }
}

@Composable
internal fun ChatMenus(chat: ChatUi, state: ChatControls, actions: ChildActions) {
    val young = ChildThemeColors.current.young
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    if (state.menu) ChatSheet({ state.menu = false }) {
        Text(stringResource(R.string.chat_more), style = MaterialTheme.typography.titleMedium)
        MenuAction(R.string.chat_search) { state.search(ChatFilter()) }
        MenuAction(R.string.chat_period) { state.search(ChatFilter()) }
        MenuAction(R.string.chat_unread) { state.search(ChatFilter(unread = true)) }
        MenuAction(R.string.chat_files) { state.search(ChatFilter(files = true)) }
        if (chat.modern && chat.items.isNotEmpty()) {
            MenuAction(R.string.chat_select) { state.menu = false; state.selection = emptySet() }
            MenuAction(R.string.chat_delete_all, true) {
                state.menu = false
                // Figer la borne au moment où le dialogue s'ouvre, avant toute nouvelle arrivée.
                state.confirm = HideMessages.Until(chat.items.first().createdAt)
            }
        }
    }
    val m = chat.items.find { it.id == state.message }
    if (m != null) ChatSheet({ state.message = null }) {
        Text(m.body, maxLines = 3, overflow = TextOverflow.Ellipsis)
        if (chat.modern) {
            Row(Modifier.horizontalScroll(rememberScrollState())) {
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
            MenuAction(if (young) R.string.chat_reply else R.string.chat_reply_to) {
                state.reply = m.id
                state.message = null
            }
        }
        if (!young) MenuAction(R.string.chat_copy) {
            clipboard.setText(AnnotatedString(m.body))
            state.message = null
        }
        val reading by MessageReader.state.collectAsState()
        MenuAction(MessageReader.labelRes(reading.of(m.id))) {
            MessageReader.toggle(context, m.id, m.body)
            state.message = null
        }
        if (chat.modern) {
            MenuAction(R.string.chat_select) { state.selection = setOf(m.id); state.message = null }
            MenuAction(R.string.chat_delete, true) {
                state.confirm = HideMessages.Selected(setOf(m.id))
                state.message = null
            }
        }
    }
    state.confirm?.let { target ->
        val ids = (target as? HideMessages.Selected)?.ids
        val one = ids?.size == 1
        val c = ChildThemeColors.current
        Dialog({ state.confirm = null }) {
            Surface(shape = RoundedCornerShape(24.dp)) {
                Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(when {
                        ids == null -> stringResource(R.string.chat_confirm_all)
                        one -> stringResource(R.string.chat_confirm_one)
                        else -> stringResource(R.string.chat_confirm_many, ids.size)
                    }, style = MaterialTheme.typography.titleMedium)
                    if (one) chat.items.find { it.id == ids?.first() }?.let { Text(it.body, maxLines = 3, overflow = TextOverflow.Ellipsis) }
                    Surface(color = c.warningBg, contentColor = c.warningInk, shape = RoundedCornerShape(16.dp)) {
                        Text(stringResource(when {
                            ids == null -> R.string.chat_warning_all
                            one -> R.string.chat_warning
                            else -> R.string.chat_warning_many
                        }), Modifier.padding(14.dp), style = MaterialTheme.typography.titleSmall)
                    }
                    OutlinedButton({ state.confirm = null }, Modifier.fillMaxWidth()) {
                        Text(stringResource(if (one && young) R.string.chat_keep else R.string.chat_cancel))
                    }
                    Button({ state.confirm = null; actions.hideMessages(target) }, Modifier.fillMaxWidth(),
                        enabled = !chat.changing && !chat.sending && chat.modern,
                        colors = ButtonDefaults.buttonColors(containerColor = c.sos, contentColor = c.onSos)) {
                        Text(stringResource(if (ids == null) R.string.chat_delete_all else R.string.chat_confirm))
                    }
                }
            }
        }
    }
}
