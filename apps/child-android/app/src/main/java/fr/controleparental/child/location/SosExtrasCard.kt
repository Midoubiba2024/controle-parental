package fr.controleparental.child.location

import android.content.Context
import android.content.Intent
import android.net.Uri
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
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
    var text by rememberSaveable(sosId) { mutableStateOf("") }
    var open by rememberSaveable(sosId) { mutableStateOf(false) }
    var dialFailed by remember { mutableStateOf(false) }

    fun reload() { notes = store.notes(System.currentTimeMillis()).filter { it.sosId == sosId } }
    fun flushNow() {
        scope.launch {
            val again = runCatching { sender.flush() }.getOrDefault(true)
            reload()
            if (again) SosExtrasSender.schedule(context)
        }
    }

    LaunchedEffect(sosId, serverKnows) {
        if (serverKnows) store.markConfirmed(sosId)
        contacts = runCatching { sender.refreshContacts() }.getOrDefault(contacts)
        flushNow()
    }
    // État affiché à jour pendant que la file se vide (réseau qui revient).
    LaunchedEffect(sosId) {
        while (true) {
            delay(5_000)
            reload()
        }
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
