package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.Canvas
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.foundation.shape.CircleShape
import fr.controleparental.child.ui.components.AppLogo
import fr.controleparental.child.ui.components.Zellige
import fr.controleparental.child.ui.components.ShortVersionLine
import java.time.format.DateTimeFormatter
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.graphics.Color
import fr.controleparental.child.ui.components.SkyHorizon
import fr.controleparental.child.ui.theme.HomeSky
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.TextButton
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import fr.controleparental.child.ui.components.ListenButton
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.ParentMessages
import fr.controleparental.child.R
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.CardTitle
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.IconBadge
import fr.controleparental.child.ui.components.PrimaryButton
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.SosSection
import fr.controleparental.child.ui.components.sosBeforeGreeting
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.ExtraTimeUi
import fr.controleparental.child.ui.model.ParentMessageUi
import fr.controleparental.child.ui.model.TodaySummary
import fr.controleparental.child.ui.model.TodayUi
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.durationText
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/**
 * Suivi de la visibilité RÉELLE de la carte SOS (au moins 60 % à l'écran, pas sortie par
 * le défilement) : « Aide en route » n'est confirmée au serveur que si l'enfant peut la
 * lire.
 */
@Composable
fun Modifier.trackSosCard(onVisible: (Float?) -> Unit): Modifier {
    val callback = rememberUpdatedState(onVisible)
    // Onglet quitté : la carte n'est plus à l'écran (null = « pas mesurée »).
    DisposableEffect(Unit) { onDispose { callback.value(null) } }
    return this.onGloballyPositioned { c ->
        // Part de la carte réellement à l'écran (boundsInWindow est rognée par la zone de défilement).
        callback.value(if (c.size.height > 0) (c.boundsInWindow().height / c.size.height).coerceIn(0f, 1f) else 0f)
    }
}

/** Les deux âges partagent la même disposition des secours et du bandeau de supervision. */
@Composable
fun HomeTab(
    state: ChildUiState,
    actions: ChildActions,
    scroll: ScrollState,
    onSosCardVisible: (Float?) -> Unit,
    deviceButton: @Composable () -> Unit,
    topBanner: @Composable () -> Unit,
    onOpenShared: () -> Unit,
) {
    val young = state.profile.simpleHome
    val sky = HomeSky.of(state.today)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val available = maxHeight
        Column(Modifier.fillMaxSize().verticalScroll(scroll).readableWidth()) {
            val first = sosBeforeGreeting()
            // Mesure avant affichage, y compris pour un prénom très long. Aucun déplacement
            // après une première image. Les détails d'un SOS restent toujours sous le 112.
            Layout(
                modifier = Modifier.fillMaxWidth().background(Color(sky.top(ChildThemeColors.current.dark)))
                    .padding(horizontal = ScreenPadding).padding(top = 12.dp),
                content = {
                    Greeting(state, sky, deviceButton)
                    SosSection(state.sos, actions, young, Modifier.trackSosCard(onSosCardVisible))
                },
            ) { children, constraints ->
                val greeting = children[0].measure(constraints)
                val sos = children[1].measure(constraints)
                val gap = 10.dp.roundToPx()
                val sosFirst = first || greeting.height + gap + (if (young) 302.dp else 246.dp).roundToPx() > available.roundToPx()
                layout(constraints.maxWidth, greeting.height + gap + sos.height) {
                    sos.placeRelative(0, if (sosFirst) 0 else greeting.height + gap)
                    greeting.placeRelative(0, if (sosFirst) sos.height + gap else 0)
                }
            }
            // Les avertissements, même très longs, ne peuvent pas repousser les secours.
            Box(Modifier.fillMaxWidth().background(Color(sky.top(ChildThemeColors.current.dark)))) {
                Column { topBanner() }
            }
            SkyHorizon(sky)
            Column(Modifier.fillMaxWidth().padding(horizontal = ScreenPadding).padding(bottom = ScreenPadding),
                verticalArrangement = Arrangement.spacedBy(BlockGap),
            ) {
                if (young) YoungToday(state.today) else TodayCard(state.today, state.rules.known)
                state.extraTime?.let { ExtraTimeBlock(it, actions) }
                // Seul le message récent de cet appairage peut être mis en avant.
                state.messages.firstOrNull { it.id == state.highlightedMessageId }?.let { LastMessageCard(it, actions) }
                if (young) {
                    TextButton(onClick = onOpenShared, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        Text(stringResource(R.string.home_young_shared_link), style = MaterialTheme.typography.labelMedium)
                    }
                } else {
                    val older = state.messages.count { it.id != state.highlightedMessageId }
                    if (older > 0) OlderMessages(older, actions)
                }
            }
        }
    }
}

@Composable
private fun Greeting(state: ChildUiState, sky: HomeSky, deviceButton: @Composable () -> Unit) {
    val c = ChildThemeColors.current
    val ink = Color(sky.ink(c.dark))
    val young = state.profile.simpleHome
    val name = state.childName
    val greeting = when {
        sky.evening -> name?.let { stringResource(R.string.home_evening_name, it) } ?: stringResource(R.string.home_evening)
        young -> name?.let { stringResource(R.string.home_young_greeting_name, it) } ?: stringResource(R.string.home_young_greeting)
        else -> name?.let { stringResource(R.string.home_greeting_name, it) } ?: stringResource(R.string.home_greeting)
    }
    val now = state.today.localTime
    val locale = LocalConfiguration.current.locales[0]
    val date = now.format(DateTimeFormatter.ofPattern(stringResource(R.string.home_date_format), locale))
        .replaceFirstChar { it.titlecase(locale) }
    val time = UiText.TimeOfDay(now.hour * 60 + now.minute).text()
    val large = LocalDensity.current.fontScale >= 1.3f
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        ShortVersionLine(state.settings.versionCode, color = ink)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AppLogo(42.dp, lightLetters = c.dark || sky.evening)
            Column(Modifier.weight(1f)) {
                if (!large) {
                    Text(greeting, color = ink, style = MaterialTheme.typography.headlineSmall)
                    Text(stringResource(R.string.home_date_time, date, time), color = ink, style = MaterialTheme.typography.bodySmall)
                }
            }
            Box(Modifier.background(MaterialTheme.colorScheme.surface, CircleShape)) { deviceButton() }
        }
        if (large) {
            Text(greeting, color = ink, style = MaterialTheme.typography.headlineSmall)
            Text(stringResource(R.string.home_date_time, date, time), color = ink, style = MaterialTheme.typography.bodySmall)
        }
        val visible = state.supervisionVisible
        val statusInk = if (visible) MaterialTheme.colorScheme.onSurface else c.warningInk
        Row(
            Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
                .background(if (visible) MaterialTheme.colorScheme.surface else c.warningBg).padding(start = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(10.dp).background(if (visible) c.success else c.warningInk, CircleShape))
            Column(Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 6.dp)) {
                Text(stringResource(if (visible) R.string.home_young_status else R.string.home_status_unavailable),
                    color = statusInk, style = MaterialTheme.typography.labelSmall)
                val mode = stringResource(if (state.reinforced) R.string.supervision_level_reinforced else R.string.supervision_level_standard)
                Text(stringResource(R.string.home_status, mode), color = statusInk, style = MaterialTheme.typography.bodySmall)
            }
            Zellige(Color(0xFFCF9C66))
        }
    }
}

@Composable
private fun TodayCard(today: TodayUi, rulesKnown: Boolean) {
    val c = ChildThemeColors.current
    val limit = today.limitMinutes
    val pause = today.nextPauseMinuteOfDay
    if (limit == null && pause == null && !rulesKnown) return
    ChildCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            val fraction = TodaySummary.ringFraction(today)
            if (fraction != null && limit != null && today.remainingMinutes != null) {
                TimeRing(fraction, today.remainingMinutes, limit)
                Spacer(Modifier.width(16.dp))
            }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                CardTitle(
                    stringResource(R.string.home_today_title),
                    icon = if (fraction == null) ChildIcons.Clock else null,
                    iconBg = c.tealSoft,
                    iconTint = c.tealInk,
                )
                if (limit != null) {
                    Text(stringResource(R.string.home_limit, durationText(limit).text()), style = MaterialTheme.typography.bodyMedium)
                    if (today.remainingMinutes == null) {
                        Text(
                            stringResource(R.string.home_usage_unknown),
                            style = MaterialTheme.typography.bodySmall,
                            color = c.inkSecondary,
                        )
                    }
                    if (today.otherDevicesMinutes != null) {
                        Text(
                            stringResource(R.string.home_other_devices, durationText(today.otherDevicesMinutes).text()),
                            style = MaterialTheme.typography.bodySmall,
                            color = c.inkSecondary,
                        )
                    }
                } else if (rulesKnown) {
                    Text(stringResource(R.string.home_no_limit), style = MaterialTheme.typography.bodyMedium)
                }
                if (pause != null) {
                    Row(
                        Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(c.brandSoft)
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(ChildIcons.Moon, contentDescription = null, tint = c.brandDark, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(
                            stringResource(R.string.home_next_pause, UiText.TimeOfDay(pause).text()),
                            style = MaterialTheme.typography.labelSmall,
                            color = c.brandDark,
                        )
                    }
                }
            }
        }
    }
}

/** Anneau du temps restant (sarcelle sur fond doux), d'après le moteur de règles. */
@Composable
fun TimeRing(
    fraction: Float,
    remainingMinutes: Int,
    limitMinutes: Int,
    sizeDp: Int = 116,
    labelRes: Int = R.string.home_remaining,
    showText: Boolean = true,
) {
    val c = ChildThemeColors.current
    val remaining = durationText(remainingMinutes).text()
    val description = stringResource(R.string.home_remaining_a11y, remaining, durationText(limitMinutes).text())
    Box(
        Modifier.size(sizeDp.dp).clearAndSetSemantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val stroke = 12.dp.toPx()
            val inset = stroke / 2
            val arcSize = Size(size.width - stroke, size.height - stroke)
            drawArc(c.tealSoft, 0f, 360f, false, Offset(inset, inset), arcSize, style = Stroke(stroke))
            if (fraction > 0f) {
                drawArc(c.teal, -90f, 360f * fraction, false, Offset(inset, inset), arcSize, style = Stroke(stroke, cap = StrokeCap.Round))
            }
        }
        if (showText) {
            // Texte DANS le dessin : taille fixe (il ne déborde pas de l'anneau quand le texte
            // du téléphone est agrandi) ; le lecteur d'écran lit la description complète.
            val density = LocalDensity.current
            val big = with(density) { 24.dp.toSp() }
            val small = with(density) { 14.dp.toSp() }
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(remaining, style = MaterialTheme.typography.headlineSmall.copy(fontSize = big, lineHeight = big * 1.15f), maxLines = 1)
                Text(
                    stringResource(labelRes),
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = small, lineHeight = small * 1.2f),
                    color = c.inkSecondary,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
internal fun LastMessageCard(message: ParentMessageUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    ChildCard(color = c.homeMessage, contentColor = c.onHomeCard, borderColor = null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconBadge(ChildIcons.Message, bg = c.gold, tint = c.onGold, size = 34.dp, iconSize = 18.dp)
            Spacer(Modifier.width(10.dp))
            Text(messageHeader(message), style = MaterialTheme.typography.labelMedium)
        }
        Text(message.body, style = MaterialTheme.typography.bodyLarge)
        ListenButton(message.id, message.body)
        PrimaryButton(
            text = stringResource(R.string.home_open_messages), onClick = actions::openMessages,
            modifier = Modifier.testTag("messages-ouvrir"),
            container = MaterialTheme.colorScheme.surface, content = MaterialTheme.colorScheme.onSurface,
            minHeight = if (c.young) 56.dp else 48.dp,
        )
    }
}

/** LOT 24 — titre d'un message : l'heure seule le jour même, sinon « hier à … » / « le 09/12 à … ». */
@Composable
fun messageHeader(message: ParentMessageUi): String {
    val w = message.sentWhen
    return when {
        w != null -> {
            val time = UiText.TimeOfDay(w.minuteOfDay).text()
            when (w.day) {
                ParentMessages.Day.TODAY -> stringResource(R.string.home_message_header_time, time)
                ParentMessages.Day.YESTERDAY -> stringResource(R.string.home_message_header_yesterday, time)
                ParentMessages.Day.OTHER -> stringResource(
                    R.string.home_message_header_date,
                    stringResource(R.string.home_message_day_month, w.dayOfMonth, w.month), time,
                )
            }
        }
        message.minuteOfDay != null -> stringResource(R.string.home_message_header_time, UiText.TimeOfDay(message.minuteOfDay).text())
        else -> stringResource(R.string.parent_message_title)
    }
}

/** Messages de cet appairage qui ne sont plus mis en avant : un appui ouvre l'onglet « Messages ». */
@Composable
private fun OlderMessages(count: Int, actions: ChildActions) {
    ChildCard(modifier = Modifier.testTag("messages-precedents")) {
        TextButton(onClick = actions::openMessages, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text(
                pluralStringResource(R.plurals.home_older_messages, count, count),
                style = MaterialTheme.typography.labelMedium,
            )
        }
    }
}

/** « Demander du temps en plus » : même demande que l'écran de pause (une seule à la fois). */
@Composable
fun ExtraTimeBlock(extra: ExtraTimeUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    val status = when {
        extra.sending -> null
        extra.failed && extra.state == RequestState.NONE -> R.string.extra_time_request_failed
        extra.state == RequestState.PENDING -> R.string.block_request_pending
        extra.state == RequestState.APPROVED -> R.string.block_request_approved
        extra.state == RequestState.DENIED -> R.string.block_request_denied
        else -> null
    }
    if (extra.canRequest || extra.sending) {
        PrimaryButton(
            text = stringResource(if (extra.sending) R.string.sos_sending else R.string.home_request_more_time),
            onClick = { actions.requestExtraTime() },
            icon = ChildIcons.PlusCircle,
            modifier = if (c.young) Modifier else Modifier.border(1.dp, c.gold, MaterialTheme.shapes.medium),
            container = if (c.young) c.gold else MaterialTheme.colorScheme.surface,
            content = if (c.young) c.onGold else MaterialTheme.colorScheme.onSurface,
            enabled = extra.canRequest,
        )
    }
    if (status != null) {
        Text(
            stringResource(status),
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
}
