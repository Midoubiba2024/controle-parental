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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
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

/** Temps d'affichage de « Message envoyé », en millisecondes. */
internal const val SENT_NOTICE_MS = 5_000L

/** Réponses en un appui : à 6 ans avec un dessin, à 12 ans sans accord de genre. */
private val QUICK_YOUNG = listOf(
    R.string.chat_quick_ok_young, R.string.chat_quick_coming_young, R.string.chat_quick_call_young,
)
private val QUICK = listOf(
    R.string.messages_quick_coming, R.string.chat_quick_there, R.string.messages_quick_call_me,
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
    val state = rememberSaveable(saver = ChatControlsSaver) { ChatControls() }
    val filter = state.filter
    val shown = remember(chat.items, filter, chat.openedUnread) {
        val zone = java.time.ZoneId.systemDefault()
        chat.items.asReversed().filter { filter == null || filter.matches(it, chat.openedUnread, zone) }
    }
    BackHandler(state.reply != null || filter != null || state.selection != null || state.emoji) {
        if (state.reply != null) {
            state.reply = null
        } else {
            state.filter = null
            state.selection = null
            state.emoji = false
        }
    }
    DisposableEffect(Unit) { onDispose { MessageReader.stop() } }
    var seenHideCount by remember { mutableIntStateOf(chat.hideCount) }
    LaunchedEffect(chat.hideCount) {
        if (chat.hideCount != seenHideCount) {
            seenHideCount = chat.hideCount
            state.selection = null
        }
    }
    var seenSentCount by remember { mutableIntStateOf(chat.sentCount) }
    LaunchedEffect(chat.sentCount) {
        if (chat.sentCount != seenSentCount) {
            seenSentCount = chat.sentCount
            state.reply = null
        }
    }
    LaunchedEffect(chat.loaded, chat.items, chat.modern) {
        if (!chat.loaded) return@LaunchedEffect
        val ids = chat.items.map { it.id }.toSet()
        if (!chat.modern || state.reply?.let { it !in ids } == true) state.reply = null
        if (state.message?.let { it !in ids } == true) state.message = null
        state.selection = if (chat.modern) state.selection?.intersect(ids) else null
    }
    val unread = shown.filter { !it.mine && (!it.read || it.id in chat.openedUnread) }
    // Dernier message déjà pris en compte : le défilement ne bouge que pour une vraie nouveauté.
    var newest by remember { mutableStateOf<String?>(null) }
    // Le premier non lu peut n'arriver qu'à la première relecture après l'ouverture.
    var anchored by remember { mutableStateOf(false) }
    var openingTarget by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(state.jump, filter, chat.loaded, chat.items.firstOrNull()?.id, chat.firstAtOpening) {
        val target = chat.firstAtOpening
        val newTarget = target != null && target != openingTarget
        openingTarget = target
        val jump = state.jump
        if (jump != null) {
            val position = shown.indexOfFirst { it.id == jump }
            if (position >= 0) list.scrollToItem(position + 1)
            newest = shown.lastOrNull()?.id
            state.jump = null
            return@LaunchedEffect
        }
        if (filter != null) {
            newest = null
            list.scrollToItem(0)
            return@LaunchedEffect
        }
        val last = shown.lastOrNull() ?: return@LaunchedEffect
        val before = newest
        // L'accueil peut déjà avoir fourni les 50 derniers. Une page précédente
        // peut déplacer le premier non lu sans que le dernier message change.
        if (newTarget) {
            val index = shown.indexOfFirst { it.id == target }
            if (index >= 0) {
                newest = last.id
                anchored = true
                list.scrollToItem(index + 1)
                return@LaunchedEffect
            }
        }
        if (last.id == before) return@LaunchedEffect
        newest = last.id
        // L'enfant était en bas : le dernier message connu est encore à l'écran, que la liste ait déjà
        // placé les nouveaux ou non (« peut défiler » répondrait selon l'instant).
        val following = before == null || list.layoutInfo.visibleItemsInfo.any { it.key == before }
        val first = unread.firstOrNull()
        if (following || last.mine) {
            val index = if (!anchored && first != null) shown.indexOf(first) else shown.lastIndex
            list.scrollToItem(index + 1)
        }
        if (first != null) anchored = true
    }
    Column(Modifier.fillMaxSize().readableWidth().imePadding()) {
        ChatHeader(chat, state, shown.size)
        ChatMenus(chat, state, actions)
        chat.actionError?.let {
            Text(stringResource(it), Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp)
                .semantics { liveRegion = LiveRegionMode.Assertive },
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
                    // Vrai aussi après « Tout effacer » : ne pas dire que les parents n'ont jamais écrit.
                    Text(stringResource(R.string.messages_empty), style = MaterialTheme.typography.titleMedium,
                        textAlign = TextAlign.Center)
                    Text(stringResource(if (c.young) R.string.messages_empty_young_hint else R.string.messages_empty_hint),
                        Modifier.padding(vertical = 6.dp), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
                    if (c.young) {
                        val hello = stringResource(R.string.chat_hello)
                        Button({ actions.post(hello, emptyList(), null) }, enabled = !chat.sending) { Text(hello) }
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
                        Surface(shape = CircleShape, color = c.neutralBg, modifier = Modifier.padding(vertical = 5.dp)) {
                            Text(dayTitle(m), Modifier.padding(horizontal = 12.dp, vertical = 2.dp),
                                style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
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
                    if (filter != null) FilledTonalButton({ state.reveal(m.id) },
                        Modifier.fillMaxWidth().padding(top = 4.dp).heightIn(min = 48.dp),
                        colors = ButtonDefaults.filledTonalButtonColors(containerColor = c.brandSoft, contentColor = c.brandDark)) {
                        Text(stringResource(R.string.chat_jump))
                    }
                }
            }
        }
        val selected = state.selection
        if (selected != null) {
            Button({ state.confirm = HideMessages.Selected(selected) },
                Modifier.fillMaxWidth().padding(8.dp).heightIn(min = if (c.young) 56.dp else 48.dp),
                enabled = selected.isNotEmpty() && !chat.changing,
                colors = ButtonDefaults.buttonColors(containerColor = c.sos, contentColor = c.onSos)) {
                Icon(ChildIcons.Trash, null, Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Text(when {
                    c.young -> stringResource(R.string.chat_delete_n, selected.size)
                    selected.isEmpty() -> stringResource(R.string.chat_delete)
                    else -> pluralStringResource(R.plurals.chat_delete_selected, selected.size, selected.size)
                })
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

/**
 * Menu qui monte du bas. La feuille de Material réserve la place des barres d'Android : avec une
 * simple fenêtre en pleine hauteur, « Fermer » passait dessous (S38.6, Android 15).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatSheet(close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    ModalBottomSheet(
        onDismissRequest = close,
        modifier = Modifier.statusBarsPadding(),
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        containerColor = MaterialTheme.colorScheme.surface,
        contentColor = MaterialTheme.colorScheme.onSurface,
        dragHandle = null,
        contentWindowInsets = { WindowInsets.navigationBars },
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            content()
            OutlinedButton(close, Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(stringResource(R.string.chat_close)) }
        }
    }
}

/** Une case du menu « + » : un dessin, un mot, une grosse cible. */
@Composable
private fun AttachTile(label: Int, icon: ImageVector, modifier: Modifier, enabled: Boolean = true,
    glyph: Int? = null, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    Surface(onClick = onClick, modifier = modifier, enabled = enabled, shape = RoundedCornerShape(16.dp),
        color = c.brandSoft, contentColor = if (enabled) c.brandDark else c.inkSecondary) {
        Column(Modifier.heightIn(min = if (c.young) 92.dp else 80.dp).padding(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            if (glyph == null) Icon(icon, null, Modifier.size(28.dp))
            else Text(stringResource(glyph), Modifier.clearAndSetSemantics {}, fontSize = 26.sp)
            Spacer(Modifier.height(4.dp))
            Text(stringResource(label), textAlign = TextAlign.Center,
                style = if (c.young) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelSmall)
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
    var hadPending by rememberSaveable { mutableStateOf(false) }
    var preparing by remember { mutableStateOf(false) }
    var attachErr by remember { mutableStateOf<Int?>(null) }
    var capturePath by rememberSaveable { mutableStateOf<String?>(null) }
    val captureAtStart = remember { capturePath }
    val openedAtMs = remember { System.currentTimeMillis() - 1_000L }

    LaunchedEffect(Unit) {
        if (hadPending && pending.isEmpty()) {
            hadPending = false
            attachErr = R.string.messages_attach_rechoose
        }
        if (pending.isEmpty()) {
            withContext(Dispatchers.IO) { MessageAttachments.cleanupStaleCaptures(context, captureAtStart, openedAtMs) }
        }
    }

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
            hadPending = cur.isNotEmpty()
            attachErr = errId ?: attachErr
            preparing = false
        }
    }

    // Sélecteurs et outils du système UNIQUEMENT (aucune autorisation CAMERA / RECORD_AUDIO / stockage).
    val pickMedia = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(MessageAttachments.MAX_IMAGES),
    ) { uris -> if (uris.isNotEmpty()) addUris(uris) }

    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val file = capturePath?.let(::File)
        capturePath = null
        if (ok && file != null && file.exists()) {
            val uri = runCatching { FileProvider.getUriForFile(context, "${context.packageName}.sosphotos", file) }.getOrNull()
            if (uri != null) addUris(listOf(uri), tempFile = file)
            else MessageAttachments.cleanupCaptureFile(file)
        } else {
            MessageAttachments.cleanupCaptureFile(file)
        }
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
                hadPending = false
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
    val large = LocalDensity.current.fontScale > 1.3f || LocalConfiguration.current.screenWidthDp < 340
    fun document() {
        attach = false
        runCatching { pickDocument.launch(DOC_MIMES) }
            .onFailure { attachErr = R.string.messages_attach_err_unavailable }
    }
    if (attach) ChatSheet({ attach = false }) {
        val young = c.young
        SheetTitle(if (young) R.string.chat_send_title else R.string.chat_attach)
        // L'appareil photo et le sélecteur du système ne s'ouvrent que dans un appui de l'enfant (SosPhotosTest).
        val picture: @Composable (Modifier) -> Unit = { m ->
            AttachTile(if (young) R.string.chat_picture else R.string.chat_camera, ChildIcons.Camera, m, onClick = {
                attach = false
                var created: File? = null
                runCatching {
                    val file = MessageAttachments.newCaptureFile(context)
                    created = file
                    val uri = FileProvider.getUriForFile(context, "${context.packageName}.sosphotos", file)
                    capturePath = file.absolutePath
                    takePicture.launch(uri)
                }.onFailure {
                    MessageAttachments.cleanupCaptureFile(created)
                    capturePath = null
                    attachErr = R.string.messages_attach_err_unavailable
                }
            })
        }
        val visual: @Composable (Modifier, Boolean) -> Unit = { m, video ->
            val label = if (video) { if (young) R.string.chat_video else R.string.chat_clip }
            else if (young) R.string.chat_image else R.string.chat_photo
            AttachTile(label, if (video) ChildIcons.Video else ChildIcons.Picture, m, onClick = {
                attach = false
                val type = if (video) ActivityResultContracts.PickVisualMedia.VideoOnly else ActivityResultContracts.PickVisualMedia.ImageOnly
                runCatching { pickMedia.launch(PickVisualMediaRequest(type)) }
                    .onFailure { attachErr = R.string.messages_attach_err_unavailable }
            })
        }
        val tiles: List<@Composable (Modifier) -> Unit> = listOf(
            picture,
            { m -> visual(m, false) },
            { m -> visual(m, true) },
            { m -> AttachTile(if (young) R.string.chat_document_young else R.string.messages_attach_document,
                ChildIcons.File, m) { document() } },
            { m -> AttachTile(if (young) R.string.chat_voice_young else R.string.chat_voice,
                ChildIcons.Microphone, m, enabled = pending.isEmpty()) { record() } },
            { m -> AttachTile(if (young) R.string.chat_smiley_young else R.string.chat_emojis_short,
                ChildIcons.Smile, m, glyph = if (young) R.string.chat_smiley_icon else null) {
                attach = false
                focus.clearFocus()
                state.emoji = true
            } },
        )
        val columns = if (young || large) 2 else 3
        for (row in tiles.chunked(columns)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (tile in row) tile(Modifier.weight(1f))
            }
        }
        if (pending.isEmpty()) MenuAction(R.string.messages_pick_audio, ChildIcons.Speaker) {
            attach = false
            attachErr = null
            chooseAudio()
        }
    }
    Column(Modifier.fillMaxWidth().heightIn(max = if (state.emoji) 340.dp else if (large) 300.dp else 250.dp).verticalScroll(rememberScrollState())) {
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
                                        hadPending = pending.isNotEmpty()
                                        attachErr = R.string.messages_audio_unreadable
                                    }
                                }
                            }
                            TextButton(enabled = ready, onClick = {
                                pending = pending.filterNot { it.id == f.id }
                                hadPending = pending.isNotEmpty()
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
                (if (c.young) QUICK_YOUNG else QUICK).forEach { res ->
                    val message = stringResource(res)
                    OutlinedButton({ actions.post(message, emptyList(), state.reply) }, enabled = ready,
                        contentPadding = PaddingValues(horizontal = 10.dp), modifier = Modifier.heightIn(min = 48.dp)) {
                        Text(message, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
        val fieldLabel = stringResource(R.string.messages_write_label)
        val field: @Composable (Modifier) -> Unit = { place ->
            Surface(place, shape = RoundedCornerShape(26.dp), color = c.neutralBg) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    BasicTextField(
                        value = text,
                        onValueChange = { text = Conversation.safeTake(it, Conversation.MAX_TEXT) },
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = c.neutralInk),
                        maxLines = 3, enabled = !chat.sending,
                        modifier = Modifier.weight(1f).testTag("messages-champ")
                            .semantics { if (text.isEmpty()) contentDescription = fieldLabel }
                            .padding(start = 12.dp, top = 12.dp, bottom = 12.dp),
                        decorationBox = { inner ->
                            if (text.isEmpty()) Text(fieldLabel, Modifier.clearAndSetSemantics {},
                                style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            inner()
                        },
                    )
                    IconButton({
                        focus.clearFocus()
                        state.emoji = !state.emoji
                    }, enabled = ready) { Icon(ChildIcons.Smile, stringResource(R.string.chat_emojis)) }
                }
            }
        }
        val add: @Composable () -> Unit = { RoundAction(ChildIcons.Add, R.string.chat_attach, ready) { attach = true } }
        val send: @Composable () -> Unit = {
            RoundAction(ChildIcons.Microphone, R.string.messages_attach_audio, ready && pending.isEmpty()) { record() }
            RoundAction(ChildIcons.Send, if (chat.sending) R.string.messages_sending else R.string.messages_send,
                ready && (state.reply == null || chat.modern) && (Conversation.clean(text) != null || pending.isNotEmpty()), send = true,
                modifier = Modifier.testTag("messages-envoyer")) {
                val clean = Conversation.clean(text)
                focus.clearFocus()
                state.emoji = false
                actions.post(clean ?: defaultCaption, pending, state.reply)
            }
        }
        Surface {
            if (large) Column(Modifier.fillMaxWidth().padding(5.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                field(Modifier.fillMaxWidth())
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    add()
                    Spacer(Modifier.weight(1f))
                    send()
                }
            } else Row(Modifier.fillMaxWidth().padding(5.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                add()
                field(Modifier.weight(1f))
                send()
            }
        }
        if (state.emoji) EmojiPanel { emoji ->
            if (text.length + emoji.length <= Conversation.MAX_TEXT) text += emoji
        }
        // « Envoyé » se dit quelques secondes, le message porte ensuite sa coche ; un échec, lui, reste affiché.
        var told by remember { mutableIntStateOf(chat.sentCount) }
        LaunchedEffect(chat.sentCount) {
            if (chat.sentCount != told) {
                delay(SENT_NOTICE_MS)
                told = chat.sentCount
            }
        }
        val status = when {
            chat.sendFailed && chat.invalidReply -> R.string.chat_invalid_reply
            chat.sendFailed -> R.string.messages_send_failed
            !chat.sending && chat.sentCount != told -> R.string.messages_sent
            else -> null
        }
        if (status != null) {
            Text(
                stringResource(status), style = MaterialTheme.typography.bodyMedium,
                color = if (chat.sendFailed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite }.testTag("messages-etat"),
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
            } else AttachmentCard(a) { actions.openAttachment(a) }
        }
    }
}

/** Hauteurs d'un dessin fixe : ce n'est pas la forme du son. */
private val WAVE = listOf(8, 16, 22, 12, 26, 10, 18, 28, 14, 20, 9, 24, 12, 16)

@Composable
private fun AttachmentCard(a: MessageAttachments.AttachmentUi, open: () -> Unit) {
    val c = ChildThemeColors.current
    val context = LocalContext.current
    val size = MessageAttachments.formatSize(context, a.sizeBytes)
    val duration = a.durationSec?.let { stringResource(R.string.chat_duration, it / 60, it % 60) }
    val audio = a.kind == MessageAttachments.Kind.AUDIO
    val label = if (audio) stringResource(R.string.chat_voice_open, duration ?: size)
    else stringResource(R.string.messages_attach_open, a.fileName, size)
    Surface(
        onClick = open,
        modifier = Modifier.widthIn(min = 200.dp).heightIn(min = 48.dp).semantics { contentDescription = label },
        shape = RoundedCornerShape(12.dp),
        color = if (audio) Color.Transparent else c.neutralBg,
        contentColor = if (audio) LocalContentColor.current else c.neutralInk,
    ) {
        Row(Modifier.padding(horizontal = if (audio) 0.dp else 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (audio) {
                Surface(Modifier.size(48.dp), shape = CircleShape, color = c.homeCoran, contentColor = c.onHomeCard) {
                    Box(contentAlignment = Alignment.Center) { Icon(ChildIcons.Play, null) }
                }
                val ink = LocalContentColor.current
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    WAVE.forEach { h -> Box(Modifier.width(3.dp).height(h.dp).background(ink, CircleShape)) }
                }
                if (duration != null) Text(duration, Modifier.clearAndSetSemantics {}, style = MaterialTheme.typography.labelSmall)
            } else {
                Icon(when (a.kind) {
                    MessageAttachments.Kind.IMAGE -> ChildIcons.Picture
                    MessageAttachments.Kind.VIDEO -> ChildIcons.Video
                    else -> ChildIcons.File
                }, null)
                Column(Modifier.clearAndSetSemantics {}) {
                    Text(a.fileName, style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    val kind = stringResource(when (a.kind) {
                        MessageAttachments.Kind.IMAGE -> R.string.chat_photo
                        MessageAttachments.Kind.VIDEO -> R.string.chat_clip
                        else -> R.string.messages_attach_document
                    })
                    Text(stringResource(R.string.chat_file_meta, kind, size), style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

/** Un message passé : ceux des parents à gauche, ceux de l'enfant à droite ; l'auteur est toujours écrit. */
/** Envoyée sans texte : le texte n'est que la légende mise par défaut (« Pièce jointe »). */
@Composable
internal fun captionOnly(m: ChatMessageUi): Boolean =
    m.attachments.isNotEmpty() && m.body == stringResource(R.string.messages_attach_default_caption)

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
    val label = stringResource(when {
        selection != null && chosen -> R.string.chat_unselect_message
        selection != null -> R.string.chat_select_message
        state.filter != null -> R.string.chat_jump
        else -> R.string.chat_actions
    })
    fun act() {
        when {
            selection != null -> state.toggle(m.id)
            state.filter != null -> state.reveal(m.id)
            else -> state.message = m.id
        }
    }
    val rowModifier = Modifier.fillMaxWidth()
        .background(if (chosen) c.brandSoft else Color.Transparent, RoundedCornerShape(16.dp))
        .then(
            if (selection != null) Modifier
                .semantics(mergeDescendants = true) { selected = chosen }
                .clickable(onClickLabel = label, onClick = ::act)
            else Modifier,
        )
    Row(rowModifier, verticalAlignment = Alignment.CenterVertically) {
    if (selection != null) Checkbox(chosen, onCheckedChange = null, modifier = Modifier.clearAndSetSemantics {})
    Box(Modifier.weight(1f), contentAlignment = if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Surface(
            modifier = Modifier.widthIn(max = 310.dp).then(if (last) Modifier.testTag("messages-dernier") else Modifier)
                .then(
                    if (selection == null) Modifier.combinedClickable(
                        onClickLabel = label, onLongClickLabel = label, onLongClick = ::act, onClick = ::act,
                    ) else Modifier,
                ),
            shape = shape,
            color = if (m.mine) c.homeMessage else MaterialTheme.colorScheme.surface,
            contentColor = if (m.mine) c.onHomeCard else MaterialTheme.colorScheme.onSurface,
            border = if (chosen) BorderStroke(3.dp, c.gold) else if (m.mine) null else BorderStroke(if (unread) 2.dp else 1.dp, if (unread) c.sosText else c.border),
        ) {
            Column(Modifier.padding(horizontal = 14.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (m.replyTo != null) {
                    val cited = chat.items.find { it.id == m.replyTo }
                    val body = Conversation.quoteBody(m, chat.items, chat.modern)
                    val quoteText = body ?: stringResource(R.string.chat_deleted)
                    val quoteSemantics = stringResource(R.string.chat_reply_prefix, quoteText)
                    val jumpId = if (body != null && selection == null) cited?.id else null
                    val jumpLabel = stringResource(R.string.chat_quote_jump)
                    Surface(
                        shape = RoundedCornerShape(8.dp), color = c.neutralBg, contentColor = c.neutralInk,
                        modifier = if (jumpId == null) Modifier
                        else Modifier.heightIn(min = 48.dp).clickable(onClickLabel = jumpLabel) { state.reveal(jumpId) },
                    ) {
                        Box(Modifier.padding(6.dp), contentAlignment = Alignment.CenterStart) {
                            Text(quoteText, Modifier.clearAndSetSemantics { text = AnnotatedString(quoteSemantics) },
                                style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                val word = state.filter?.query.orEmpty().trim()
                val match = m.body.indexOf(word, ignoreCase = true)
                // Une pièce jointe envoyée sans texte : sa carte suffit, rien à lire à voix haute.
                val cardOnly = selection == null && captionOnly(m)
                if (!cardOnly) Text(buildAnnotatedString {
                    append(m.body)
                    if (word.isNotEmpty() && match >= 0) addStyle(SpanStyle(color = c.onGold, background = c.gold), match, match + word.length)
                }, style = if (c.young) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium)
                if (m.attachments.isNotEmpty() && selection == null) AttachmentsList(m.attachments, actions)
                MessageMeta(m)
                if (c.young && !m.mine && selection == null && !cardOnly) ListenButton(m.id, m.body,
                    Modifier.widthIn(min = 200.dp), filled = true)
                if (m.reactions.isNotEmpty()) Row {
                    for (reaction in m.reactions) {
                        val who = stringResource(if (reaction.mine) R.string.messages_author_me else R.string.messages_author_parents)
                        val desc = stringResource(R.string.chat_reaction_by, who, reaction.emoji)
                        // Un texte, pas une description : sinon TalkBack ne lirait plus le message.
                        Text(reaction.emoji, Modifier.clearAndSetSemantics { text = AnnotatedString(desc) })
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

/**
 * Sous le texte, seulement l'heure (le jour est dans le séparateur), et pour l'enfant « envoyé » ou
 * « lu ». TalkBack reçoit la phrase complète : auteur, jour, heure, lu.
 */
@Composable
private fun MessageMeta(m: ChatMessageUi) {
    val author = stringResource(if (m.mine) R.string.messages_author_me else R.string.messages_author_parents)
    val whenUi = m.sentWhen
    val full = when {
        whenUi == null -> author
        m.mine && m.read -> stringResource(R.string.messages_meta_read, author, whenUi.label())
        else -> stringResource(R.string.messages_meta, author, whenUi.label())
    }
    val time = whenUi?.let { UiText.TimeOfDay(it.minuteOfDay).text() }.orEmpty()
    val short = when {
        !m.mine -> time
        m.read -> stringResource(R.string.chat_time_read, time)
        else -> stringResource(R.string.chat_time_sent, time)
    }
    Text(short, Modifier.clearAndSetSemantics { text = AnnotatedString(full) },
        style = MaterialTheme.typography.labelSmall, fontSize = 12.sp)
}

/** « Aujourd'hui · samedi 2 janvier ». */
@Composable
private fun dayTitle(m: ChatMessageUi): String {
    // Les libellés « Hier » et « Aujourd’hui » sont en français, même sur un Android anglophone.
    val locale = java.util.Locale.FRENCH
    val date = Instant.ofEpochMilli(m.sentAtMs).atZone(ZoneId.systemDefault()).toLocalDate()
    val pattern = stringResource(if (date.dayOfMonth == 1) R.string.chat_day_pattern_first else R.string.chat_day_pattern)
    val day = DateTimeFormatter.ofPattern(pattern, locale).format(date)
    return when (m.sentWhen?.day) {
        ParentMessages.Day.TODAY -> stringResource(R.string.chat_today, day)
        ParentMessages.Day.YESTERDAY -> stringResource(R.string.chat_yesterday, day)
        else -> day.replaceFirstChar { it.titlecase(locale) }
    }
}
