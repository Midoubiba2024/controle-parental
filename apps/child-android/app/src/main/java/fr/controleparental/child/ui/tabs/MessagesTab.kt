package fr.controleparental.child.ui.tabs

import android.app.Activity
import android.content.Intent
import android.media.MediaPlayer
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LifecycleResumeEffect
import fr.controleparental.child.R
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.CardTitle
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.IconBadge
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
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        ScreenHeader(stringResource(R.string.messages_screen_title), stringResource(R.string.messages_subtitle))
        if (chat.offline) Text(stringResource(R.string.messages_offline), style = MaterialTheme.typography.bodyMedium)
        LastFromParents(chat, actions)
        WriteCard(chat, actions)
        if (chat.others.isNotEmpty()) {
            Text(
                stringResource(R.string.messages_history), style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.semantics { heading() },
            )
            chat.others.forEach { Bubble(it, actions) }
        }
    }
}

@Composable
private fun LastFromParents(chat: ChatUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    val last = chat.lastFromParents
    if (last == null) {
        // Rien tant que la première lecture n'a pas réussi : « aucun message » serait peut-être faux.
        if (chat.loaded) ChildCard { Text(stringResource(R.string.messages_empty), style = MaterialTheme.typography.bodyLarge) }
        return
    }
    ChildCard(color = c.messageBg, borderColor = c.messageBorder, modifier = Modifier.testTag("messages-dernier")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            IconBadge(ChildIcons.Message, bg = c.brandSoft, tint = c.brandDark, size = 34.dp, iconSize = 18.dp)
            Text(meta(last), style = MaterialTheme.typography.labelMedium, color = c.messageTitle)
        }
        Text(last.body, style = MaterialTheme.typography.headlineSmall)
        if (last.attachments.isNotEmpty()) AttachmentsList(last.attachments, actions)
        ListenButton(last.id, last.body)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WriteCard(chat: ChatUi, actions: ChildActions) {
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

    ChildCard {
        CardTitle(stringResource(R.string.messages_write_title), ChildIcons.Send, iconBg = c.tealSoft, iconTint = c.tealInk)
        OutlinedTextField(
            value = text,
            onValueChange = { text = Conversation.safeTake(it, Conversation.MAX_TEXT) },
            label = { Text(stringResource(R.string.messages_write_label)) },
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth().testTag("messages-champ"),
        )
        // Lot B3 : boutons d'ajout par les outils système (aperçu + Envoyer ou Retirer).
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                onClick = {
                    runCatching { pickMedia.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }
                },
                enabled = !chat.sending && !preparing,
                modifier = Modifier.heightIn(min = 44.dp),
                shape = RoundedCornerShape(999.dp),
            ) { Text(stringResource(R.string.messages_attach_media)) }
            OutlinedButton(
                onClick = {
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
                },
                enabled = !chat.sending && !preparing,
                modifier = Modifier.heightIn(min = 44.dp),
                shape = RoundedCornerShape(999.dp),
            ) { Text(stringResource(R.string.messages_attach_camera)) }
            OutlinedButton(
                onClick = {
                    attachErr = null
                    // La visibilité des applications peut masquer un dictaphone pourtant disponible.
                    runCatching {
                        recordAudio.launch(Intent(MediaStore.Audio.Media.RECORD_SOUND_ACTION))
                    }.onFailure {
                        attachErr = R.string.messages_audio_missing
                        chooseAudio()
                    }
                },
                enabled = !chat.sending && !preparing && pending.isEmpty(),
                modifier = Modifier.heightIn(min = 44.dp),
                shape = RoundedCornerShape(999.dp),
            ) { Text(stringResource(R.string.messages_attach_audio)) }
            OutlinedButton(
                onClick = { attachErr = null; chooseAudio() },
                enabled = !chat.sending && !preparing && pending.isEmpty(),
                modifier = Modifier.heightIn(min = 44.dp),
                shape = RoundedCornerShape(999.dp),
            ) { Text(stringResource(R.string.messages_pick_audio)) }
            OutlinedButton(
                onClick = {
                    runCatching { pickDocument.launch(DOC_MIMES) }
                        .onFailure { attachErr = R.string.messages_attach_err_unavailable }
                },
                enabled = !chat.sending && !preparing,
                modifier = Modifier.heightIn(min = 44.dp),
                shape = RoundedCornerShape(999.dp),
            ) { Text(stringResource(R.string.messages_attach_document)) }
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
                            TextButton(onClick = {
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

        val canSend = !chat.sending && !preparing && (Conversation.clean(text) != null || pending.isNotEmpty())
        PrimaryButton(
            stringResource(if (chat.sending) R.string.messages_sending else R.string.messages_send),
            onClick = {
                val clean = Conversation.clean(text)
                if (pending.isNotEmpty()) {
                    actions.sendMessageWithAttachments(clean ?: defaultCaption, pending)
                } else if (clean != null) {
                    actions.sendMessage(clean)
                }
            },
            icon = ChildIcons.Send,
            enabled = canSend,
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
        Text(stringResource(R.string.messages_quick_label), style = MaterialTheme.typography.labelMedium, color = c.inkSecondary)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            QUICK.forEach { res ->
                val message = stringResource(res)
                OutlinedButton(
                    onClick = { actions.sendMessage(message) }, enabled = !chat.sending,
                    modifier = Modifier.heightIn(min = 48.dp), shape = RoundedCornerShape(999.dp),
                ) { Text(message) }
            }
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
@Composable
private fun Bubble(m: ChatMessageUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    val shape = if (m.mine) {
        RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 20.dp, bottomEnd = 6.dp)
    } else {
        RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 6.dp, bottomEnd = 20.dp)
    }
    val side = if (m.mine) Modifier.padding(start = 32.dp) else Modifier.padding(end = 32.dp)
    Surface(
        modifier = side.fillMaxWidth(),
        shape = shape,
        color = if (m.mine) c.brandSoft else c.messageBg,
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(1.dp, if (m.mine) c.border else c.messageBorder),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(meta(m), style = MaterialTheme.typography.labelSmall, color = if (m.mine) c.brandDark else c.messageTitle)
            Text(m.body, style = MaterialTheme.typography.bodyLarge)
            if (m.attachments.isNotEmpty()) AttachmentsList(m.attachments, actions)
            if (!m.mine) ListenButton(m.id, m.body)
        }
    }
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
