package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import fr.controleparental.child.R
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.model.TodayUi
import fr.controleparental.child.ui.model.TodaySummary
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.durationText
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/** Temps et coucher simplifiés pour le jeune enfant. */
@Composable
internal fun YoungToday(today: TodayUi) {
    val c = ChildThemeColors.current
    val fraction = TodaySummary.ringFraction(today)
    if (today.limitMinutes != null) {
        ChildCard(radius = 28.dp, padding = 20.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (fraction != null && today.remainingMinutes != null) {
                    TimeRing(fraction, today.remainingMinutes, today.limitMinutes, sizeDp = 88, showText = false)
                    Spacer(Modifier.width(18.dp))
                    Column {
                        Text(stringResource(R.string.home_young_still), style = MaterialTheme.typography.titleMedium, color = c.inkSecondary)
                        Text(
                            durationText(today.remainingMinutes).text(),
                            style = MaterialTheme.typography.displayMedium,
                        )
                    }
                } else {
                    Icon(ChildIcons.Clock, contentDescription = null, modifier = Modifier.size(56.dp))
                    Spacer(Modifier.width(18.dp))
                    Text(
                        stringResource(R.string.home_limit, durationText(today.limitMinutes).text()),
                        style = MaterialTheme.typography.headlineSmall,
                    )
                }
            }
            today.otherDevicesMinutes?.let {
                Text(stringResource(R.string.home_other_devices, durationText(it).text()), style = MaterialTheme.typography.bodyMedium, color = c.inkSecondary)
            }
        }
    }
    today.nextPauseMinuteOfDay?.let { minute ->
        ChildCard(color = c.brandSoft, contentColor = c.brandDark, borderColor = null, radius = 28.dp, padding = 20.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(ChildIcons.Moon, contentDescription = null, modifier = Modifier.size(48.dp))
                Spacer(Modifier.width(18.dp))
                Text(
                    stringResource(R.string.home_young_bedtime, UiText.TimeOfDay(minute).text()),
                    style = MaterialTheme.typography.headlineSmall.copy(fontSize = 28.sp, lineHeight = 34.sp),
                )
            }
        }
    }
}
