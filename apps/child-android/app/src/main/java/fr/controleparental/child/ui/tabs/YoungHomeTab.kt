package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import fr.controleparental.child.R
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.ListenButton
import fr.controleparental.child.ui.components.AppLogo
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.ShortVersionLine
import fr.controleparental.child.ui.components.SosSection
import fr.controleparental.child.ui.components.sosBeforeGreeting
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.TodaySummary
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.durationText
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/**
 * Onglet « Accueil » du JEUNE ENFANT (profil young_child) — maquette Petite.dc.html :
 * peu de mots, gros pictogrammes. Le SOS et l'appel d'urgence restent en haut (l'appel
 * juste sous le SOS : jamais à chercher), puis le temps qui reste et l'heure du dodo.
 */
@Composable
fun YoungHomeTab(
    state: ChildUiState,
    actions: ChildActions,
    scroll: ScrollState,
    onSosCardVisible: (Float?) -> Unit,
    onOpenShared: () -> Unit,
    deviceButton: @Composable () -> Unit = {},
) {
    val c = ChildThemeColors.current
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        val sosFirst = sosBeforeGreeting()
        if (!sosFirst) YoungGreeting(state, deviceButton)
        SosSection(state.sos, actions, young = true, modifier = Modifier.trackSosCard(onSosCardVisible))
        if (sosFirst) YoungGreeting(state, deviceButton)

        val today = state.today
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
            ChildCard(color = c.nightBg, contentColor = c.nightInk, borderColor = null, radius = 28.dp, padding = 20.dp) {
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
        // LOT 24 — seulement le dernier message, de moins de 24 h, de l'appairage courant.
        state.messages.firstOrNull { it.id == state.highlightedMessageId }?.let { m ->
            ChildCard(color = c.messageBg, borderColor = c.messageBorder, radius = 28.dp) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(ChildIcons.Message, contentDescription = null, tint = c.messageTitle, modifier = Modifier.size(28.dp))
                    Spacer(Modifier.width(10.dp))
                    Text(stringResource(R.string.parent_message_title), style = MaterialTheme.typography.labelMedium, color = c.messageTitle)
                }
                Text(m.body, style = MaterialTheme.typography.bodyLarge)
                ListenButton(m.id, m.body)
                OpenMessagesButton(actions)
            }
        }
        state.extraTime?.let { ExtraTimeBlock(it, actions) }
        TextButton(onClick = onOpenShared, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text(stringResource(R.string.home_young_shared_link), style = MaterialTheme.typography.labelMedium)
        }
    }
}

/** Numéro de version, puis le bonjour du jeune enfant. */
@Composable
private fun YoungGreeting(state: ChildUiState, deviceButton: @Composable () -> Unit) {
    val c = ChildThemeColors.current
    // LOT 36 — à la place de l'ancienne ligne sous l'en-tête : le bloc SOS ne descend pas.
    ShortVersionLine(state.settings.versionCode)
    Row(verticalAlignment = Alignment.CenterVertically) {
        AppLogo(52.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(stringResource(R.string.home_young_greeting), style = MaterialTheme.typography.displaySmall)
            Box(
                Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(c.successSoft)
                    .padding(horizontal = 10.dp, vertical = 2.dp),
            ) {
                Text(
                    stringResource(R.string.home_young_status),
                    style = MaterialTheme.typography.labelSmall,
                    color = c.successInk,
                )
            }
        }
        deviceButton()
    }
}
