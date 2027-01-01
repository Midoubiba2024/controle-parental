package fr.controleparental.child.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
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

/** « Écouter » : le téléphone lit [text] à voix haute, seulement si l'enfant appuie ([MessageReader]). */
@Composable
fun ListenButton(
    messageId: String, text: String, modifier: Modifier = Modifier,
    label: Int = R.string.message_listen, tag: String = "messages-ecouter",
) {
    val context = LocalContext.current
    val state by MessageReader.state.collectAsState()
    // Écran ou onglet quitté : la voix se tait.
    DisposableEffect(messageId, text) {
        onDispose { if (MessageReader.state.value.key == messageId) MessageReader.stop() }
    }
    val phase = state.of(messageId)
    OutlinedButton(
        onClick = { MessageReader.toggle(context, messageId, text) },
        modifier = modifier.heightIn(min = 48.dp).testTag(tag).semantics { liveRegion = LiveRegionMode.Polite },
        colors = ButtonDefaults.outlinedButtonColors(contentColor = LocalContentColor.current),
        border = BorderStroke(1.dp, LocalContentColor.current),
    ) {
        Icon(ChildIcons.Speaker, contentDescription = null, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Text(stringResource(if (phase == MessageReader.Phase.IDLE) label else MessageReader.labelRes(phase)))
    }
}
