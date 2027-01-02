package fr.controleparental.child.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import fr.controleparental.child.R
import fr.controleparental.child.attention.MessageReader
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/** « Écouter » : le téléphone lit [text] à voix haute, seulement si l'enfant appuie ([MessageReader]). */
@Composable
fun ListenButton(
    messageId: String, text: String, modifier: Modifier = Modifier,
    label: Int = R.string.message_listen, tag: String = "messages-ecouter", filled: Boolean = false,
) {
    val context = LocalContext.current
    val phase = listenPhase(messageId, text)
    OutlinedButton(
        onClick = { MessageReader.toggle(context, messageId, text) },
        modifier = modifier.heightIn(min = 48.dp).testTag(tag).semantics { liveRegion = LiveRegionMode.Polite },
        colors = if (filled) ButtonDefaults.buttonColors(
            containerColor = ChildThemeColors.current.brandSoft, contentColor = ChildThemeColors.current.brandDark,
        ) else ButtonDefaults.outlinedButtonColors(contentColor = LocalContentColor.current),
        border = if (filled) null else BorderStroke(1.dp, LocalContentColor.current),
    ) {
        Icon(ChildIcons.Speaker, contentDescription = null, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Text(stringResource(if (phase == MessageReader.Phase.IDLE) label else MessageReader.labelRes(phase)))
    }
}

/** État de la lecture de [messageId] ; écran ou onglet quitté, la voix se tait. */
@Composable
private fun listenPhase(messageId: String, text: String): MessageReader.Phase {
    val state by MessageReader.state.collectAsState()
    DisposableEffect(messageId, text) {
        onDispose { if (MessageReader.state.value.key == messageId) MessageReader.stop() }
    }
    return state.of(messageId)
}

/**
 * Petit haut-parleur au bout d'une ligne : zone d'appui de 48 dp. TalkBack annonce
 * « Écouter : [name] », puis « Arrêter la lecture » tant que la voix parle.
 */
@Composable
fun ListenIconButton(messageId: String, text: String, name: String, tag: String) {
    val context = LocalContext.current
    val phase = listenPhase(messageId, text)
    val speaking = phase == MessageReader.Phase.PREPARING || phase == MessageReader.Phase.SPEAKING
    val description = if (phase == MessageReader.Phase.IDLE) {
        stringResource(R.string.rules_listen_line, name)
    } else {
        stringResource(MessageReader.labelRes(phase))
    }
    IconButton(
        onClick = { MessageReader.toggle(context, messageId, text) },
        modifier = Modifier.size(48.dp).testTag(tag).semantics { liveRegion = LiveRegionMode.Polite },
    ) {
        Icon(if (speaking) ChildIcons.Stop else ChildIcons.Speaker, contentDescription = description,
            modifier = Modifier.size(24.dp))
    }
}
