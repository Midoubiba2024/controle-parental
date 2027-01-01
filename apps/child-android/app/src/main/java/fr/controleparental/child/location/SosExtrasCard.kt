package fr.controleparental.child.location

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.enforce.DialerIntent
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

/**
 * LOT 20 — Compléments du SOS, affichés SOUS la carte SOS une fois le SOS parti
 * (jamais avant, jamais à la place du bouton « Appeler le 112 », qui reste dans la barre fixe) :
 *  - « Ajouter un message » : messages rapides en un appui, ou texte libre (200 car.) ;
 *    l'enfant voit l'état de chacun (envoyé / en attente) ;
 *  - « Appeler papa / maman » : composeur du système, numéro pré-rempli — l'enfant
 *    appuie lui-même sur Appeler (SosCall).
 * Fichier séparé : la mise en page de l'écran appartient au LOT 16.
 *
 * @param sosId SOS local suivi (null : rien à afficher) ;
 * @param serverKnows le serveur a confirmé connaître ce SOS (lecture de son état réussie).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun SosExtrasCard(sosId: String?, serverKnows: Boolean) {
    if (sosId == null) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val store = remember { SosExtrasStore(context) }
    val sender = remember { SosExtrasSender(context) }
    var notes by remember(sosId) { mutableStateOf(store.notes(System.currentTimeMillis()).filter { it.sosId == sosId }) }
    var contacts by remember { mutableStateOf(store.contacts()) }
    var channels by remember { mutableStateOf(store.channels()) }
    var text by rememberSaveable(sosId) { mutableStateOf("") }
    var open by rememberSaveable(sosId) { mutableStateOf(false) }
    var dialFailed by remember { mutableStateOf(false) }
    var photos by remember(sosId) { mutableStateOf(store.photos(System.currentTimeMillis()).filter { it.sosId == sosId }) }
    var photoProblem by remember { mutableStateOf<Int?>(null) }
    var preparing by remember { mutableStateOf(false) }
    // Fichier de la photo en cours de prise (appareil photo du système), dans le cache PRIVÉ de l'appli.
    var captureFile by rememberSaveable(sosId) { mutableStateOf<String?>(null) }
    // LOT 24 — horloge du retour affiché sur les boutons rapides (fenêtre d'anti-rebond),
    // appui répété sur un message déjà parti, et liste « Tes messages » ramenée à l'écran.
    var nowWall by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var repeatedId by remember(sosId) { mutableStateOf<String?>(null) }
    val reassurance = stringResource(R.string.sos_reassurance)
    val notesInView = remember { BringIntoViewRequester() }
    val focus = LocalFocusManager.current

    fun reload() {
        val now = System.currentTimeMillis()
        notes = store.notes(now).filter { it.sosId == sosId }
        photos = store.photos(now).filter { it.sosId == sosId }
        nowWall = now
        repeatedId = repeatedId?.takeIf { id ->
            notes.any { it.id == id && kotlin.math.abs(now - it.createdWallMs) < SosExtras.QUICK_REPEAT_MS }
        }
    }
    fun flushNow() {
        scope.launch {
            val again = runCatching { sender.flush() }.getOrDefault(true)
            reload()
            if (again) runCatching { SosExtrasSender.schedule(context) }
        }
    }

    LaunchedEffect(sosId, serverKnows) {
        if (serverKnows) store.markConfirmed(sosId)
        contacts = runCatching { sender.refreshContacts() }.getOrDefault(contacts)
        channels = store.channels()
        flushNow()
    }
    // État affiché à jour pendant que la file se vide (réseau qui revient).
    LaunchedEffect(sosId) {
        while (true) {
            delay(5_000)
            reload()
        }
    }

    /** Photos rendues par le sélecteur ou l'appareil photo, suite à un GESTE de l'enfant. */
    fun attach(uris: List<Uri>) {
        if (uris.isEmpty()) return
        scope.launch {
            preparing = true; photoProblem = null
            for (uri in uris.take(SosPhotos.remaining(store.photos(System.currentTimeMillis()), sosId))) {
                val ready = withContext(Dispatchers.Default) { SosPhotoSanitizer.prepare(context, uri) }
                if (ready == null) { photoProblem = R.string.sos_photos_unreadable; continue }
                store.addPhoto(SosPhotos.Photo(UUID.randomUUID().toString(), sosId, ready.jpeg.size, ready.width, ready.height,
                    System.currentTimeMillis()), ready.jpeg)
            }
            captureFile?.let { File(it).delete() }
            preparing = false
            reload()
            flushNow()
        }
    }
    val pickMany = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(SosPhotos.MAX_PER_SOS)) { attach(it) }
    val pickOne = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> attach(listOfNotNull(uri)) }
    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val f = captureFile
        if (ok && f != null) attach(listOf(Uri.fromFile(File(f)))) else f?.let { File(it).delete() }
    }

    fun add(quick: String?, free: String?, presetText: Boolean = false) {
        val clean = if (free != null) SosExtras.cleanText(free) else null
        if (!SosExtras.valid(quick, clean)) return
        val now = System.currentTimeMillis()
        // LOT 24 — clavier refermé et liste « Tes messages » ramenée à l'écran : l'enfant VOIT
        // que son message est pris en compte (il était caché par le clavier).
        focus.clearFocus()
        scope.launch { delay(150); runCatching { notesInView.bringIntoView() } }
        // Anti-rebond : le même message rapide, pour ce SOS, n'est pas renvoyé dans la fenêtre
        // (lu dans la file elle-même : des appuis en rafale sont tous vus). Le premier part
        // tout de suite, sans aucun délai.
        val previous = when {
            quick != null -> SosExtras.recentQuick(store.notes(now), sosId, quick, now)
            presetText && clean != null -> SosExtras.recentPreset(store.notes(now), sosId, clean, now)
            else -> null
        }
        repeatedId = previous?.id
        if (previous != null) {
            reload()
            return
        }
        store.add(SosExtras.Note(UUID.randomUUID().toString(), sosId, quick, clean, now, presetText = presetText))
        reload()
        flushNow()
    }

    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        HorizontalDivider()
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.sos_extras_title), style = MaterialTheme.typography.titleSmall)
        Text(stringResource(R.string.sos_extras_intro), style = MaterialTheme.typography.bodySmall)
        // Transparence : par quels moyens ce SOS prévient tes parents (en plus de leur console).
        channels?.let { c ->
            val names = listOfNotNull(
                stringResource(R.string.sos_channel_push).takeIf { c.push },
                stringResource(R.string.sos_channel_sms).takeIf { c.sms },
                stringResource(R.string.sos_channel_whatsapp).takeIf { c.whatsapp },
            )
            Text(
                if (names.isEmpty()) stringResource(R.string.sos_channels_console_only)
                else stringResource(R.string.sos_channels_active, names.joinToString(stringResource(R.string.sos_channels_separator))),
                style = MaterialTheme.typography.bodySmall,
            )
        }
        Spacer(Modifier.height(8.dp))

        // --- Appeler papa / maman (composeur pré-rempli, jamais d'appel automatique) ---
        contacts.forEach { c ->
            OutlinedButton(onClick = { dialFailed = !dial(context, c.phone) }) {
                Text(stringResource(R.string.sos_extras_call_parent, c.label))
            }
        }
        if (contacts.isNotEmpty()) {
            Text(stringResource(R.string.sos_extras_call_hint), style = MaterialTheme.typography.bodySmall)
        }
        if (dialFailed) {
            Text(stringResource(R.string.sos_extras_dial_failed), color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall)
        }
        Spacer(Modifier.height(8.dp))

        // --- Ajouter un message -----------------------------------------------------
        if (!open) {
            Button(onClick = { open = true }) { Text(stringResource(R.string.sos_extras_add_message)) }
        } else {
            Text(stringResource(R.string.sos_extras_quick_label), style = MaterialTheme.typography.bodyMedium)
            SosExtras.Quick.entries.forEach { q ->
                // LOT 24 — retour immédiat SUR le bouton touché, annoncé au lecteur d'écran.
                val recent = SosExtras.recentQuick(notes, sosId, q.code, nowWall)
                val label = quickButtonText(quickText(q.code), recent?.state)
                OutlinedButton(
                    onClick = { add(q.code, null) },
                    modifier = Modifier
                        .semantics { contentDescription = label; liveRegion = LiveRegionMode.Polite }
                        .testTag("sos-rapide-${q.code}"),
                ) { Text(label) }
            }
            Spacer(Modifier.height(12.dp))
            HorizontalDivider()
            Spacer(Modifier.height(12.dp))
            val recent = SosExtras.recentPreset(notes, sosId, reassurance, nowWall)
            val label = quickButtonText(reassurance, recent?.state)
            FilledTonalButton(
                onClick = { add(null, reassurance, presetText = true) },
                shape = MaterialTheme.shapes.medium,
                modifier = Modifier.fillMaxWidth().testTag("sos-rassurer")
                    .semantics { contentDescription = label; liveRegion = LiveRegionMode.Polite },
            ) { Text(label) }
            Text(stringResource(R.string.sos_reassurance_hint), style = MaterialTheme.typography.bodySmall)
            if (repeatedId != null) {
                Text(
                    stringResource(R.string.sos_quick_already),
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("sos-rapide-deja"),
                )
            }
            SentNotes(notes, Modifier.bringIntoViewRequester(notesInView))
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(
                value = text,
                onValueChange = { if (it.length <= SosExtras.MAX_TEXT) text = it },
                label = { Text(stringResource(R.string.sos_extras_text_label)) },
                supportingText = { Text(stringResource(R.string.sos_extras_text_count, text.length, SosExtras.MAX_TEXT)) },
                modifier = Modifier.fillMaxWidth(),
            )
            Button(enabled = SosExtras.cleanText(text) != null, onClick = { add(null, text); text = "" }) {
                Text(stringResource(R.string.sos_extras_send))
            }
        }

        // --- Photos : 3 au plus, choisies ou prises par l'enfant lui-même -------------------
        //     (sélecteur et appareil photo DU SYSTÈME ; l'appli n'a pas l'autorisation CAMERA).
        val left = SosPhotos.remaining(photos, sosId)
        Spacer(Modifier.height(8.dp))
        if (left > 0) {
            OutlinedButton(enabled = !preparing, onClick = {
                val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                if (left >= 2) pickMany.launch(request) else pickOne.launch(request)
            }) { Text(stringResource(R.string.sos_photos_choose)) }
            OutlinedButton(enabled = !preparing, onClick = {
                val dir = SosExtrasSender.captureDir(context).apply { mkdirs() }
                val f = File(dir, "${UUID.randomUUID()}.jpg")
                captureFile = f.absolutePath
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.sosphotos", f)
                try { takePicture.launch(uri) } catch (_: RuntimeException) { photoProblem = R.string.sos_photos_no_camera; f.delete() }
            }) { Text(stringResource(R.string.sos_photos_take)) }
            Text(stringResource(R.string.sos_photos_hint, left), style = MaterialTheme.typography.bodySmall)
        } else {
            Text(stringResource(R.string.sos_photos_max), style = MaterialTheme.typography.bodySmall)
        }
        if (preparing) Text(stringResource(R.string.sos_photos_preparing), style = MaterialTheme.typography.bodySmall)
        photoProblem?.let { Text(stringResource(it), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        photos.forEachIndexed { i, p ->
            val state = stringResource(
                when (p.state) {
                    SosPhotos.State.SENT -> R.string.sos_extras_state_sent
                    SosPhotos.State.PENDING -> R.string.sos_extras_state_pending
                    SosPhotos.State.REFUSED -> R.string.sos_extras_state_refused
                },
            )
            Text(stringResource(R.string.sos_photos_line, i + 1, state), style = MaterialTheme.typography.bodySmall)
        }

        // --- Ce que l'enfant a envoyé (LOT 24 : juste sous les messages rapides quand la
        //     zone « Ajouter un message » est ouverte ; ici sinon) ----------------------------
        if (!open) SentNotes(notes, Modifier.bringIntoViewRequester(notesInView))
    }
}

/** « Tes messages : » et l'état de chacun (envoyé, en attente, refusé). */
@Composable
private fun SentNotes(notes: List<SosExtras.Note>, modifier: Modifier = Modifier) {
    if (notes.isEmpty()) return
    Column(modifier.fillMaxWidth().testTag("sos-tes-messages")) {
        Spacer(Modifier.height(8.dp))
        Text(stringResource(R.string.sos_extras_sent_title), style = MaterialTheme.typography.bodyMedium)
        notes.forEach { n ->
            val body = n.quick?.let { quickText(it) } ?: n.text.orEmpty()
            val state = stringResource(
                when (n.state) {
                    SosExtras.State.SENT -> R.string.sos_extras_state_sent
                    SosExtras.State.PENDING -> R.string.sos_extras_state_pending
                    SosExtras.State.REFUSED -> R.string.sos_extras_state_refused
                },
            )
            val line = stringResource(R.string.sos_extras_note_line, body, state)
            Text(line, style = MaterialTheme.typography.bodySmall, modifier = Modifier.semantics { contentDescription = line })
        }
    }
}

/** Texte d'un bouton rapide : le message, ou son retour (« ✓ Envoyé : … ») juste après l'appui. */
@Composable
private fun quickButtonText(text: String, recent: SosExtras.State?): String {
    return when (recent) {
        null -> text
        SosExtras.State.SENT -> stringResource(R.string.sos_quick_feedback_sent, text)
        SosExtras.State.PENDING -> stringResource(R.string.sos_quick_feedback_pending, text)
        SosExtras.State.REFUSED -> stringResource(R.string.sos_quick_feedback_refused, text)
    }
}

@Composable
private fun quickText(code: String): String = stringResource(
    when (code) {
        SosExtras.Quick.LOST.code -> R.string.sos_quick_lost
        SosExtras.Quick.DANGER.code -> R.string.sos_quick_danger
        SosExtras.Quick.CALL_ME.code -> R.string.sos_quick_call_me
        else -> R.string.sos_quick_battery_low
    },
)

/** Ouvre le composeur, numéro pré-rempli (ACTION_DIAL). Rend faux si rien n'a pu s'ouvrir. */
private fun dial(context: Context, phone: String): Boolean {
    SosCall.dialUri(phone) ?: return false
    AttentionCoordinator.onDialerOpening()   // aucun message ne sonne ni ne recouvre l'appel (LOT 36)
    return DialerIntent.open(context, phone)
}
