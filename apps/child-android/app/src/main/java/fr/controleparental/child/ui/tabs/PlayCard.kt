package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.enforce.UpcomingWarning
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.model.TodayUi
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.durationText
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildThemeColors

/** Liste dans la page, jamais de dialogue au-dessus des secours. */
@Composable
internal fun PlayCard(today: TodayUi, actions: ChildActions) {
    val young = ChildThemeColors.current.young
    var expanded by remember { mutableStateOf(false) }
    var requested by remember(today.apps) { mutableStateOf<String?>(null) }
    val play = today.play?.takeIf { requested == null || requested == it.app.pkg }
    val target = Modifier.fillMaxWidth().heightIn(min = if (young) 56.dp else 48.dp)
    ChildCard(Modifier.testTag("jouer")) {
        Text(stringResource(if (young) R.string.play_question else R.string.play_question_short),
            style = MaterialTheme.typography.titleMedium)
        Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
            if (play == null) {
                Text(stringResource(if (today.needsChoice && requested == null) R.string.play_pick_first
                    else R.string.play_unknown))
            } else {
                val d = play.decision
                Text(stringResource(if (d.blocked) R.string.play_no else R.string.play_yes, play.app.label),
                    style = MaterialTheme.typography.titleMedium)
                if (d.blocked) {
                    Text(stringResource(BlockOverlay.messageRes(d.reason)))
                    val end = d.untilMinuteOfDay ?: d.pauseEndMinute
                    Text(if (end == null) stringResource(R.string.play_unknown_end)
                        else stringResource(if (d.pauseEndMinute != null) R.string.play_pause_end else R.string.block_until,
                            UiText.TimeOfDay(end).text()))
                } else {
                    UpcomingWarning.due(play.app.pkg, d, emptySet())?.let { warning ->
                        val start = warning.startMinuteOfDay
                        Text(if (start == null) stringResource(R.string.warning_title)
                            else stringResource(R.string.warning_schedule_at, UiText.TimeOfDay(start).text()))
                        Text(stringResource(if (young) R.string.warning_gentle else R.string.warning_save))
                    }
                    if (d.inGrace) Text(stringResource(R.string.play_grace))
                    d.remainingMs?.let {
                        Text(stringResource(R.string.play_budget, durationText(((it + 59_999) / 60_000).toInt()).text()))
                    }
                }
            }
        }
        if (today.apps.size > 1 || (play == null && today.apps.isNotEmpty())) {
            TextButton(onClick = { expanded = !expanded }, modifier = target) {
                Text(stringResource(if (expanded) R.string.play_close else R.string.play_choose))
            }
            if (expanded) today.apps.forEach { app ->
                TextButton(onClick = {
                    requested = app.pkg
                    expanded = false
                    actions.chooseApp(app.pkg)
                }, modifier = target) { Text(app.label) }
            }
        }
    }
}
