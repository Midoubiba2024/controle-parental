package fr.controleparental.child.location

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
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
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

/**
 * LOT 20 — Compléments du SOS, affichés SOUS la carte SOS une fois le SOS parti
 * (jamais avant, jamais à la place du bouton « Appeler le 112 », qui reste au-dessus) :
 *  - « Ajouter un message » : messages rapides en un appui, ou texte libre (200 car.) ;
 *    l'enfant voit l'état de chacun (envoyé / en attente) ;
 *  - « Appeler papa / maman » : composeur du système, numéro pré-rempli — l'enfant
 *    appuie lui-même sur Appeler (SosCall).
 * Fichier séparé : la mise en page de l'écran appartient au LOT 16.
 *
 * @param sosId SOS local suivi (null : rien à afficher) ;
 * @param serverKnows le serveur a confirmé connaître ce SOS (lecture de son état réussie).
 */
@Composable
fun SosExtrasCard(sosId: String?, serverKnows: Boolean) {
    if (sosId == null) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val store = remember { SosExtrasStore(context) }
    val sender = remember { SosExtrasSender(context) }
    var notes by remember { mutableStateOf(store.notes(System.currentTimeMillis()).filter { it.sosId == sosId }) }
    var contacts by remember { mutableStateOf(store.contacts()) }
    var channels by remember { mutableStateOf(store.channels()) }
    var text by rememberSaveable(sosId) { mutableStateOf("") }
    var open by rememberSaveable(sosId) { mutableStateOf(false) }
    var dialFailed by remember { mutableStateOf(false) }
    var photos by remember { mutableStateOf(store.photos(System.currentTimeMillis()).filter { it.sosId == sosId }) }
    var photoProblem by remember { mutableStateOf<Int?>(null) }
    var preparing by remember { mutableStateOf(false) }
    // Fichier de la photo en cours de prise (appareil photo du système), dans le cache PRIVÉ de l'appli.
    var captureFile by rememberSaveable(sosId) { mutableStateOf<String?>(null) }

    fun reload() {
        val now = System.currentTimeMillis()
        notes = store.notes(now).filter { it.sosId == sosId }
        photos = store.photos(now).filter { it.sosId == sosId }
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

    fun add(quick: String?, free: String?) {
        val clean = if (free != null) SosExtras.cleanText(free) else null
        if (!SosExtras.valid(quick, clean)) return
        store.add(SosExtras.Note(UUID.randomUUID().toString(), sosId, quick, clean, System.currentTimeMillis()))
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
                OutlinedButton(onClick = { add(q.code, null) }) { Text(quickText(q.code)) }
            }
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
                val dir = File(context.cacheDir, "sos-capture").apply { mkdirs() }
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

        // --- Ce que l'enfant a envoyé, et où en est chaque envoi ---------------------------
        if (notes.isNotEmpty()) {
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
    val uri = SosCall.dialUri(phone) ?: return false
    return try {
        context.startActivity(Intent(SosCall.ACTION, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: RuntimeException) {
        false
    }
}
