package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.ListenButton
import fr.controleparental.child.ui.components.PrimaryButton
import fr.controleparental.child.ui.components.ScreenHeader
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.ChatMessageUi
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.Conversation
import fr.controleparental.child.ui.model.ParentMessages
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/** Réponses en un appui, écrites pour être comprises dès 6 ans. */
private val QUICK = listOf(
    R.string.messages_quick_ok, R.string.messages_quick_coming, R.string.messages_quick_fine,
    R.string.messages_quick_call_me, R.string.messages_quick_upset,
)

/**
 * Onglet « Messages » : lire et répondre au même endroit. De haut en bas : le dernier message des
 * parents, en grand ; « Écrire à mes parents » ; puis toute la conversation, la plus récente d'abord.
 */
@Composable
fun MessagesTab(chat: ChatUi, actions: ChildActions) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        ScreenHeader(stringResource(R.string.nav_messages), stringResource(R.string.messages_subtitle))
        if (chat.offline) Text(stringResource(R.string.messages_offline), style = MaterialTheme.typography.bodyMedium)
        LastFromParents(chat)
        WriteCard(chat, actions)
        if (chat.others.isNotEmpty()) {
            Text(
                stringResource(R.string.messages_history), style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.semantics { heading() },
            )
            chat.others.forEach { Bubble(it) }
        }
    }
}

@Composable
private fun LastFromParents(chat: ChatUi) {
    val c = ChildThemeColors.current
    val last = chat.lastFromParents
    if (last == null) {
        // Rien tant que la première lecture n'a pas réussi : « aucun message » serait peut-être faux.
        if (chat.loaded) ChildCard { Text(stringResource(R.string.messages_empty), style = MaterialTheme.typography.bodyLarge) }
        return
    }
    ChildCard(color = c.messageBg, borderColor = c.messageBorder, modifier = Modifier.testTag("messages-dernier")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(ChildIcons.Message, contentDescription = null, tint = c.messageTitle, modifier = Modifier.size(24.dp))
            Text(meta(last), style = MaterialTheme.typography.labelMedium, color = c.messageTitle)
        }
        Text(last.body, style = MaterialTheme.typography.headlineSmall)
        ListenButton(last.id, last.body)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WriteCard(chat: ChatUi, actions: ChildActions) {
    var text by rememberSaveable { mutableStateOf("") }
    // Parti : le champ se vide, sauf si l'enfant a déjà commencé la suite. En échec, son texte reste.
    LaunchedEffect(chat.sentCount) { if (chat.sentCount > 0 && Conversation.clean(text) == chat.sentText) text = "" }
    ChildCard {
        Text(
            stringResource(R.string.messages_write_title), style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.semantics { heading() },
        )
        OutlinedTextField(
            value = text,
            onValueChange = { if (it.length <= Conversation.MAX_TEXT) text = it },
            label = { Text(stringResource(R.string.messages_write_label)) },
            modifier = Modifier.fillMaxWidth().testTag("messages-champ"),
        )
        PrimaryButton(
            stringResource(if (chat.sending) R.string.messages_sending else R.string.messages_send),
            onClick = { Conversation.clean(text)?.let(actions::sendMessage) },
            enabled = !chat.sending && Conversation.clean(text) != null,
            modifier = Modifier.fillMaxWidth().testTag("messages-envoyer"),
        )
        val status = when {
            chat.sendFailed -> R.string.messages_send_failed
            !chat.sending && chat.sentCount > 0 -> R.string.messages_sent
            else -> null
        }
        if (status != null) {
            Text(
                stringResource(status), style = MaterialTheme.typography.bodyMedium,
                color = if (chat.sendFailed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("messages-etat"),
            )
        }
        Text(stringResource(R.string.messages_quick_label), style = MaterialTheme.typography.labelMedium)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            QUICK.forEach { res ->
                val message = stringResource(res)
                OutlinedButton(
                    onClick = { actions.sendMessage(message) }, enabled = !chat.sending,
                    modifier = Modifier.heightIn(min = 48.dp), shape = RoundedCornerShape(14.dp),
                ) { Text(message) }
            }
        }
    }
}

/** Un message passé : ceux des parents à gauche, ceux de l'enfant à droite ; l'auteur est toujours écrit. */
@Composable
private fun Bubble(m: ChatMessageUi) {
    val c = ChildThemeColors.current
    val content: @Composable ColumnScope.() -> Unit = {
        Text(meta(m), style = MaterialTheme.typography.labelSmall)
        Text(m.body, style = MaterialTheme.typography.bodyLarge)
        if (!m.mine) ListenButton(m.id, m.body)
    }
    val side = if (m.mine) Modifier.padding(start = 32.dp) else Modifier.padding(end = 32.dp)
    if (m.mine) ChildCard(modifier = side, color = c.brandSoft, content = content)
    else ChildCard(modifier = side, color = c.messageBg, borderColor = c.messageBorder, content = content)
}

/** « Tes parents · hier à 18:42 », « Toi · 18:45 · lu par tes parents ». */
@Composable
private fun meta(m: ChatMessageUi): String {
    val author = stringResource(if (m.mine) R.string.messages_author_me else R.string.messages_author_parents)
    val w = m.sentWhen ?: return author
    val time = UiText.TimeOfDay(w.minuteOfDay).text()
    val whenText = when (w.day) {
        ParentMessages.Day.TODAY -> time
        ParentMessages.Day.YESTERDAY -> stringResource(R.string.messages_when_yesterday, time)
        ParentMessages.Day.OTHER ->
            stringResource(R.string.messages_when_date, stringResource(R.string.home_message_day_month, w.dayOfMonth, w.month), time)
    }
    return if (m.mine && m.read) stringResource(R.string.messages_meta_read, author, whenText)
    else stringResource(R.string.messages_meta, author, whenText)
}
