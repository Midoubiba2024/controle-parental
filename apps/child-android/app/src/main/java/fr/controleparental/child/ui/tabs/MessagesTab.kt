package fr.controleparental.child.ui.tabs

import android.app.Activity
import android.content.Intent
import android.media.MediaPlayer
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.clickable
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.runtime.DisposableEffect
import fr.controleparental.child.attention.MessageReader
import fr.controleparental.child.ui.model.HideMessages
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.*
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LifecycleResumeEffect
import fr.controleparental.child.R
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.ListenButton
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
    R.string.messages_quick_ok, R.string.messages_quick_coming, R.string.messages_quick_call_me,
)

private val DOC_MIMES = arrayOf(
    "application/pdf",
    "text/plain",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
)

/**
 * Onglet « Échanges » : lire et répondre au même endroit (texte + pièces jointes Lot B3).
 * Aucune autorisation CAMERA, RECORD_AUDIO ni accès aux fichiers : sélecteurs système uniquement.
 */
@Composable
fun MessagesTab(chat: ChatUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    val list = rememberLazyListState()
    val state = remember { ChatControls() }
    val filter = state.filter
    val shown = remember(chat.items, filter, chat.openedUnread) {
        val zone = java.time.ZoneId.systemDefault()
        chat.items.asReversed().filter { filter == null || filter.matches(it, chat.openedUnread, zone) }
    }
    BackHandler(filter != null || state.selection != null || state.emoji) {
        state.filter = null
        state.selection = null
        state.emoji = false
    }
    DisposableEffect(Unit) { onDispose { MessageReader.stop() } }
    LaunchedEffect(chat.hideCount) { state.selection = null }
    LaunchedEffect(chat.sentCount) { state.reply = null }
    LaunchedEffect(chat.items, chat.modern) {
        val ids = chat.items.map { it.id }.toSet()
        if (!chat.modern || state.reply?.let { it !in ids } == true) state.reply = null
        if (state.message?.let { it !in ids } == true) state.message = null
        state.selection = if (chat.modern) state.selection?.intersect(ids) else null
    }
    val unread = shown.filter { !it.mine && (!it.read || it.id in chat.openedUnread) }
    var opened by remember { mutableStateOf(false) }
    LaunchedEffect(state.jump, filter, chat.loaded, chat.items.firstOrNull()?.id) {
        if (state.jump != null) {
            val position = shown.indexOfFirst { it.id == state.jump }
            if (position >= 0) list.scrollToItem(position + 1)
            state.jump = null
            return@LaunchedEffect
        }
        if (filter != null) {
            list.scrollToItem(0)
            return@LaunchedEffect
        }
        if (shown.isNotEmpty()) {
            val first = unread.firstOrNull()
            if (!opened || shown.last().mine || !list.canScrollForward) {
                val index = if (!opened && first != null) shown.indexOf(first) else shown.lastIndex
                list.scrollToItem(index + 1)
            }
            opened = true
        }
    }
    Column(Modifier.fillMaxSize().readableWidth().imePadding()) {
        ChatHeader(chat, state, shown.size)
        ChatMenus(chat, state, actions)
        chat.actionError?.let {
            Text(stringResource(it), Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                color = c.sosText, style = MaterialTheme.typography.labelSmall)
        }
        if (filter != null && chat.more) {
            OutlinedButton(actions::olderMessages, Modifier.align(Alignment.CenterHorizontally), enabled = !chat.loadingOlder) {
                Text(stringResource(if (chat.loadingOlder) R.string.chat_loading else R.string.chat_older),
                    style = MaterialTheme.typography.labelSmall)
            }
        }
        if (chat.offline) Text(stringResource(R.string.messages_offline), style = MaterialTheme.typography.bodySmall)
        if (shown.isEmpty()) {
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                if (chat.loaded && filter == null) {
                    Text(stringResource(R.string.chat_empty), fontSize = 52.sp)
                    Text(stringResource(R.string.messages_empty), style = MaterialTheme.typography.titleSmall)
                    if (c.young) {
                        val hello = stringResource(R.string.chat_hello)
                        Button({ actions.sendMessage(hello) }, enabled = !chat.sending) { Text(hello) }
                    }
                }
            }
        } else LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list,
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(7.dp, Alignment.Bottom)) {
            item {
                if (filter == null && chat.more) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    OutlinedButton(actions::olderMessages, enabled = !chat.loadingOlder) {
                        Text(stringResource(if (chat.loadingOlder) R.string.chat_loading else R.string.chat_older),
                            style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            itemsIndexed(shown, key = { _, m -> m.id }) { index, m ->
                val date = m.sentWhen
                val previous = shown.getOrNull(index - 1)?.sentWhen
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (date != null && (previous?.month != date.month || previous.dayOfMonth != date.dayOfMonth)) {
                        val day = stringResource(R.string.home_message_day_month, date.dayOfMonth, date.month)
                        Surface(shape = CircleShape, color = c.neutralBg, modifier = Modifier.padding(vertical = 5.dp)) {
                            Text(when (date.day) {
                                ParentMessages.Day.TODAY -> stringResource(R.string.chat_today, day)
                                ParentMessages.Day.YESTERDAY -> stringResource(R.string.chat_yesterday, day)
                                else -> day
                            }, Modifier.padding(horizontal = 12.dp, vertical = 2.dp), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                    if (m.id == unread.firstOrNull()?.id) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            HorizontalDivider(Modifier.weight(1f), color = c.sosText)
                            Text(pluralStringResource(R.plurals.messages_badge_description, unread.size, unread.size),
                                Modifier.padding(6.dp), color = c.sosText, style = MaterialTheme.typography.labelSmall)
                            HorizontalDivider(Modifier.weight(1f), color = c.sosText)
                        }
                    }
                    Bubble(m, actions, m == chat.lastFromParents, m in unread, state, chat)
                    if (filter != null) TextButton({ state.reveal(m.id) }) { Text(stringResource(R.string.chat_jump)) }
                }
            }
        }
        val selected = state.selection
        if (selected != null) {
            Button({ state.confirm = HideMessages.Selected(selected) }, Modifier.fillMaxWidth().padding(8.dp),
                enabled = selected.isNotEmpty() && !chat.changing,
                colors = ButtonDefaults.buttonColors(containerColor = c.sos, contentColor = c.onSos)) {
                Text(stringResource(R.string.chat_delete_n, selected.size))
            }
        }
        WriteCard(chat, actions, state)
    }
}

@Composable
internal fun RoundAction(icon: ImageVector, label: Int, enabled: Boolean = true, send: Boolean = false,
    modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    FilledIconButton(onClick, modifier.size(if (c.young) 52.dp else 48.dp), enabled = enabled,
        colors = IconButtonDefaults.filledIconButtonColors(
            containerColor = if (send) c.homeCoran else c.neutralBg,
            contentColor = if (send) c.onHomeCard else c.neutralInk,
        )) { Icon(icon, stringResource(label)) }
}

@Composable
internal fun ChatSheet(close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Dialog(onDismissRequest = close) {
        Surface(shape = RoundedCornerShape(24.dp)) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                content()
                OutlinedButton(close, Modifier.fillMaxWidth()) { Text(stringResource(R.string.chat_close)) }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WriteCard(chat: ChatUi, actions: ChildActions, state: ChatControls) {
    val focus = LocalFocusManager.current
    val c = ChildThemeColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    var pending by remember { mutableStateOf<List<MessageAttachments.PendingFile>>(emptyList()) }
    var preparing by remember { mutableStateOf(false) }
    var attachErr by remember { mutableStateOf<Int?>(null) }
    var captureUri by remember { mutableStateOf<Uri?>(null) }
    var captureFile by remember { mutableStateOf<File?>(null) }

    fun errorRes(err: MessageAttachments.ValidationError): Int = when (err) {
        MessageAttachments.ValidationError.TYPE_FORBIDDEN -> R.string.messages_attach_err_type
        MessageAttachments.ValidationError.MIX_NOT_ALLOWED -> R.string.messages_attach_err_mix
        MessageAttachments.ValidationError.MAX_IMAGES -> R.string.messages_attach_err_max_images
        MessageAttachments.ValidationError.SINGLE_NON_IMAGE -> R.string.messages_attach_err_single
        MessageAttachments.ValidationError.TOO_LARGE -> R.string.messages_attach_err_size
        MessageAttachments.ValidationError.VIDEO_TOO_LONG -> R.string.messages_attach_err_video_len
        MessageAttachments.ValidationError.AUDIO_TOO_LONG -> R.string.messages_attach_err_audio_len
        MessageAttachments.ValidationError.DURATION_UNKNOWN -> R.string.messages_attach_err_duration
        MessageAttachments.ValidationError.AUDIO_UNREADABLE -> R.string.messages_audio_unreadable
    }

    // Point B11 + C17 : décodage, compression et lecture sur Dispatchers.IO, et nettoyage
    // immédiat des fichiers temporaires cache/msg-capture après préparation ou annulation.
    fun addUris(uris: List<Uri>, expectedKind: MessageAttachments.Kind? = null, tempFile: File? = null) {
        attachErr = null
        preparing = true
        val snapshot = pending
        scope.launch {
            var cur = snapshot
            var errId: Int? = null
            try {
                withContext(Dispatchers.IO) {
                    for (uri in uris) {
                        val (item, err) = MessageAttachments.prepareFromUri(context, uri, cur, expectedKind)
                        if (err != null) {
                            errId = errorRes(err)
                            break
                        }
                        if (item != null) cur = cur + item
                    }
                }
            } finally {
                MessageAttachments.cleanupCaptureFile(tempFile)
            }
            pending = cur
            attachErr = errId
            preparing = false
        }
    }

    // Sélecteurs et outils du système UNIQUEMENT (aucune autorisation CAMERA / RECORD_AUDIO / stockage).
    val pickMedia = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(MessageAttachments.MAX_IMAGES),
    ) { uris -> if (uris.isNotEmpty()) addUris(uris) }

    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = captureUri
        val file = captureFile
        captureUri = null
        captureFile = null
        if (ok && uri != null) addUris(listOf(uri), tempFile = file)
        else MessageAttachments.cleanupCaptureFile(file)
    }

    val pickDocument = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) addUris(listOf(uri))
    }

    val pickAudioFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) addUris(listOf(uri), expectedKind = MessageAttachments.Kind.AUDIO)
    }

    fun chooseAudio() {
        runCatching { pickAudioFile.launch(arrayOf("audio/*")) }
            .onFailure { attachErr = R.string.messages_attach_err_unavailable }
    }

    val recordAudio = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val data = res.data
        val uri = if (res.resultCode == Activity.RESULT_OK) {
            data?.data ?: data?.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
        } else null
        when {
            uri == null -> attachErr = R.string.messages_audio_empty
            uri.scheme != "content" -> attachErr = R.string.messages_audio_unreadable
            else -> addUris(listOf(uri), expectedKind = MessageAttachments.Kind.AUDIO)
        }
    }

    val defaultCaption = stringResource(R.string.messages_attach_default_caption)

    // Parti : le champ et la sélection se vident, sauf si l'enfant a déjà commencé la suite.
    LaunchedEffect(chat.sentCount) {
        if (chat.sentCount > 0) {
            val clean = Conversation.clean(text)
            if (clean == chat.sentText || (clean == null && chat.sentText == defaultCaption)) {
                text = ""
                pending = emptyList()
                attachErr = null
                MessageAttachments.cleanupCaptureDir(context)
            }
        }
    }

    var attach by remember { mutableStateOf(false) }
    if (state.selection != null || state.filter != null) return
    val ready = !chat.sending && !preparing && !chat.changing
    fun record() {
        attach = false
        attachErr = null
        runCatching { recordAudio.launch(Intent(MediaStore.Audio.Media.RECORD_SOUND_ACTION)) }
            .onFailure { attachErr = R.string.messages_audio_missing; chooseAudio() }
    }
    if (attach) ChatSheet({ attach = false }) {
        Text(stringResource(R.string.chat_attach), style = MaterialTheme.typography.titleMedium)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            FilledTonalButton(onClick = {
                attach = false
                var created: File? = null
                runCatching {
                    val file = MessageAttachments.newCaptureFile(context)
                    created = file
                    val uri = FileProvider.getUriForFile(context, "${context.packageName}.sosphotos", file)
                    captureFile = file
                    captureUri = uri
                    takePicture.launch(uri)
                }.onFailure {
                    MessageAttachments.cleanupCaptureFile(created)
                    captureFile = null
                    captureUri = null
                    attachErr = R.string.messages_attach_err_unavailable
                }
            }) { Text(stringResource(R.string.chat_picture)) }
            for (video in listOf(false, true)) {
                FilledTonalButton(onClick = {
                    attach = false
                    val type = if (video) ActivityResultContracts.PickVisualMedia.VideoOnly else ActivityResultContracts.PickVisualMedia.ImageOnly
                    runCatching { pickMedia.launch(PickVisualMediaRequest(type)) }
                        .onFailure { attachErr = R.string.messages_attach_err_unavailable }
                }) { Text(stringResource(if (video) R.string.chat_video else R.string.chat_image)) }
            }
            FilledTonalButton(onClick = {
                attach = false
                runCatching { pickDocument.launch(DOC_MIMES) }
                    .onFailure { attachErr = R.string.messages_attach_err_unavailable }
            }) { Text(stringResource(R.string.messages_attach_document)) }
            FilledTonalButton(onClick = ::record, enabled = pending.isEmpty()) { Text(stringResource(R.string.messages_attach_audio)) }
            FilledTonalButton(onClick = { attach = false; attachErr = null; chooseAudio() }, enabled = pending.isEmpty()) {
                Text(stringResource(R.string.messages_pick_audio))
            }
        }
    }
    Column(Modifier.fillMaxWidth().heightIn(max = if (state.emoji) 340.dp else 250.dp).verticalScroll(rememberScrollState())) {
        chat.items.find { it.id == state.reply }?.let { quote ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(quote.body, Modifier.weight(1f).padding(horizontal = 12.dp), style = MaterialTheme.typography.bodySmall,
                    maxLines = 2, overflow = TextOverflow.Ellipsis)
                IconButton({ state.reply = null }) { Icon(ChildIcons.Close, stringResource(R.string.chat_cancel)) }
            }
        }
        if (pending.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                pending.forEach { f ->
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = c.brandSoft,
                        border = BorderStroke(1.dp, c.border),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(f.fileName, style = MaterialTheme.typography.bodyMedium)
                                val sizeLabel = MessageAttachments.formatSize(context, f.sizeBytes)
                                val metaLabel = f.durationSec?.let { sec ->
                                    stringResource(
                                        R.string.messages_attach_meta_with_duration,
                                        sizeLabel,
                                        stringResource(R.string.messages_attach_duration_sec, sec),
                                    )
                                } ?: sizeLabel
                                Text(
                                    metaLabel,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = c.inkSecondary,
                                )
                                if (f.kind == MessageAttachments.Kind.AUDIO && f.bytes != null) {
                                    AudioPreview(f.bytes) {
                                        pending = pending.filterNot { it.id == f.id }
                                        attachErr = R.string.messages_audio_unreadable
                                    }
                                }
                            }
                            TextButton(enabled = ready, onClick = {
                                pending = pending.filterNot { it.id == f.id }
                                if (pending.isEmpty()) MessageAttachments.cleanupCaptureDir(context)
                            }) {
                                Text(stringResource(R.string.messages_attach_remove))
                            }
                        }
                    }
                }
            }
        }
        attachErr?.let { errId ->
            Text(stringResource(errId), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        }

        if (pending.isEmpty() && !state.emoji && state.reply == null) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally)) {
                QUICK.forEach { res ->
                    val message = stringResource(res)
                    OutlinedButton({ actions.post(message, emptyList(), state.reply) }, enabled = ready,
                        contentPadding = PaddingValues(horizontal = 10.dp), modifier = Modifier.heightIn(min = 48.dp)) {
                        Text(message, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
        Surface {
            Row(Modifier.fillMaxWidth().padding(5.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                RoundAction(ChildIcons.Add, R.string.chat_attach, ready) { attach = true }
                Surface(Modifier.weight(1f), shape = RoundedCornerShape(26.dp), color = c.neutralBg) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                    BasicTextField(
                        value = text,
                        onValueChange = { text = Conversation.safeTake(it, Conversation.MAX_TEXT) },
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = c.neutralInk),
                        maxLines = 3, enabled = !chat.sending,
                        modifier = Modifier.weight(1f).testTag("messages-champ").padding(start = 10.dp, top = 12.dp, bottom = 12.dp),
                        decorationBox = { inner ->
                            if (text.isEmpty()) Text(stringResource(R.string.messages_write_label),
                                style = MaterialTheme.typography.bodyMedium, maxLines = 1)
                            inner()
                        },
                    )
                    IconButton({
                        focus.clearFocus()
                        state.emoji = !state.emoji
                    }, enabled = ready) { Icon(ChildIcons.Smile, stringResource(R.string.chat_emojis)) }
                    }
                }
                RoundAction(ChildIcons.Microphone, R.string.messages_attach_audio, ready && pending.isEmpty()) { record() }
                RoundAction(ChildIcons.Send, if (chat.sending) R.string.messages_sending else R.string.messages_send,
                    ready && (Conversation.clean(text) != null || pending.isNotEmpty()), send = true,
                    modifier = Modifier.testTag("messages-envoyer")) {
                    val clean = Conversation.clean(text)
                    focus.clearFocus()
                    state.emoji = false
                    actions.post(clean ?: defaultCaption, pending, state.reply)
                }
            }
        }
        if (state.emoji) EmojiPanel { emoji ->
            if (text.length + emoji.length <= Conversation.MAX_TEXT) text += emoji
        }
        val status = when {
            chat.sendFailed && chat.invalidReply -> R.string.chat_invalid_reply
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
    }
}

@Composable
private fun AudioPreview(bytes: ByteArray, onError: () -> Unit) {
    var player by remember(bytes) { mutableStateOf<MediaPlayer?>(null) }
    fun stop() {
        player?.release()
        player = null
    }
    LifecycleResumeEffect(bytes) { onPauseOrDispose { stop() } }
    TextButton(onClick = {
        if (player != null) stop()
        else runCatching {
            val audio = MediaPlayer()
            player = audio
            audio.setOnPreparedListener { if (player === it) it.start() }
            audio.setOnCompletionListener { if (player === it) stop() }
            audio.setOnErrorListener { failed, _, _ ->
                if (player === failed) { stop(); onError() }
                true
            }
            audio.setDataSource(MessageAttachments.AudioSource(bytes))
            audio.prepareAsync()
        }.onFailure { stop(); onError() }
    }) {
        Text(stringResource(if (player == null) R.string.messages_audio_play else R.string.messages_audio_stop))
    }
}

@Composable
private fun AttachmentsList(items: List<MessageAttachments.AttachmentUi>, actions: ChildActions) {
    val c = ChildThemeColors.current
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items.forEach { a ->
            if (a.expired) {
                Text(
                    stringResource(R.string.messages_attach_expired, a.fileName),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.inkSecondary,
                )
            } else {
                OutlinedButton(
                    onClick = { actions.openAttachment(a) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text(
                        stringResource(
                            R.string.messages_attach_open,
                            a.fileName,
                            MessageAttachments.formatSize(context, a.sizeBytes),
                        ),
                    )
                }
            }
        }
    }
}

/** Un message passé : ceux des parents à gauche, ceux de l'enfant à droite ; l'auteur est toujours écrit. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Bubble(m: ChatMessageUi, actions: ChildActions, last: Boolean, unread: Boolean,
    state: ChatControls, chat: ChatUi) {
    val c = ChildThemeColors.current
    val shape = if (m.mine) {
        RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 20.dp, bottomEnd = 6.dp)
    } else {
        RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 6.dp, bottomEnd = 20.dp)
    }
    val selection = state.selection
    val chosen = selection?.contains(m.id) == true
    val label = stringResource(if (state.filter != null) R.string.chat_jump else R.string.chat_actions)
    fun act() {
        when {
            selection != null -> state.toggle(m.id)
            state.filter != null -> state.reveal(m.id)
            else -> state.message = m.id
        }
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    if (selection != null) Checkbox(chosen, { act() })
    Box(Modifier.weight(1f), contentAlignment = if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Surface(
            modifier = Modifier.widthIn(max = 310.dp).then(if (last) Modifier.testTag("messages-dernier") else Modifier)
                .semantics { if (selection != null) selected = chosen }
                .combinedClickable(onClickLabel = label, onLongClickLabel = label, onLongClick = ::act, onClick = ::act),
            shape = shape,
            color = if (m.mine) c.homeMessage else MaterialTheme.colorScheme.surface,
            contentColor = if (m.mine) c.onHomeCard else MaterialTheme.colorScheme.onSurface,
            border = if (chosen) BorderStroke(3.dp, c.gold) else if (m.mine) null else BorderStroke(if (unread) 2.dp else 1.dp, if (unread) c.sosText else c.border),
        ) {
            Column(Modifier.padding(horizontal = 14.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (m.replyTo != null) {
                    val cited = chat.items.find { it.id == m.replyTo }
                    val body = cited?.body ?: m.quote?.body
                    Surface(shape = RoundedCornerShape(8.dp), color = c.neutralBg, contentColor = c.neutralInk,
                        modifier = if (cited == null || selection != null) Modifier else Modifier.clickable { state.reveal(cited.id) }) {
                        Text(body ?: stringResource(R.string.chat_deleted), Modifier.padding(6.dp),
                            style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
                val word = state.filter?.query.orEmpty().trim()
                val match = m.body.indexOf(word, ignoreCase = true)
                Text(buildAnnotatedString {
                    append(m.body)
                    if (word.isNotEmpty() && match >= 0) addStyle(SpanStyle(color = c.onGold, background = c.gold), match, match + word.length)
                }, style = if (c.young) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium)
                if (m.attachments.isNotEmpty() && selection == null) AttachmentsList(m.attachments, actions)
                Text(meta(m), style = MaterialTheme.typography.labelSmall, fontSize = 12.sp)
                if (c.young && !m.mine && selection == null) ListenButton(m.id, m.body)
                if (m.reactions.isNotEmpty()) Row {
                    for (reaction in m.reactions) {
                        val who = stringResource(if (reaction.mine) R.string.messages_author_me else R.string.messages_author_parents)
                        val desc = stringResource(R.string.chat_reaction_by, who, reaction.emoji)
                        Text(reaction.emoji, Modifier.clearAndSetSemantics { contentDescription = desc })
                    }
                }
            }
        }
    }
    }
}

/** Le même repère sur l'accueil et dans les deux sens de la conversation. */
@Composable
internal fun ParentMessages.When.label(): String {
    val date = stringResource(R.string.home_message_day_month, dayOfMonth, month)
    val time = UiText.TimeOfDay(minuteOfDay).text()
    return if (day == ParentMessages.Day.YESTERDAY) stringResource(R.string.messages_when_yesterday, time, date)
    else stringResource(R.string.messages_when_date, date, time)
}

@Composable
private fun meta(m: ChatMessageUi): String {
    val author = stringResource(if (m.mine) R.string.messages_author_me else R.string.messages_author_parents)
    val whenText = m.sentWhen?.label() ?: return author
    return if (m.mine && m.read) stringResource(R.string.messages_meta_read, author, whenText)
    else stringResource(R.string.messages_meta, author, whenText)
}
