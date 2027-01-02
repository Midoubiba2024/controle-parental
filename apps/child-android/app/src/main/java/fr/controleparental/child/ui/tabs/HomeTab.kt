package fr.controleparental.child.ui.tabs

import android.text.format.DateFormat
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import fr.controleparental.child.ui.LocalIdentity
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.ui.text.rememberTextMeasurer
import java.time.LocalDateTime
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.Role
import fr.controleparental.child.ui.components.AvatarPicture
import fr.controleparental.child.ui.theme.Avatar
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.TextButton
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import fr.controleparental.child.ui.components.ListenButton
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.R
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.IconBadge
import fr.controleparental.child.ui.components.PrimaryButton
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.SosSection
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import fr.controleparental.child.ui.components.SosDetails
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

/** Les deux âges partagent la même disposition des secours et du bandeau de supervision. */
@Composable
fun HomeTab(
    state: ChildUiState,
    actions: ChildActions,
    scroll: ScrollState,
    onSosCardVisible: (Float?) -> Unit,
    deviceButton: @Composable () -> Unit,
    topBanner: @Composable () -> Unit,
    avatar: Avatar,
    onStyle: () -> Unit,
    onOpenShared: () -> Unit,
    onOpenCoran: () -> Unit,
) {
    val young = state.profile.simpleHome
    val sky = HomeSky.of(state.today)
    val scope = rememberCoroutineScope()
    val sos = state.sos
    LaunchedEffect(sos.failed, sos.stage, sos.alreadySent, sos.busy) {
        if (sos.failed || sos.stage != null || sos.alreadySent || sos.busy) scroll.scrollTo(0)
    }
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).fillMaxWidth().testTag("page-accueil").verticalScroll(scroll).readableWidth()) {
            Column(
                Modifier.fillMaxWidth().background(Color(sky.top(ChildThemeColors.current.dark)))
                    .padding(horizontal = ScreenPadding).padding(top = 12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                ShortVersionLine(state.settings.versionCode, color = Color(sky.ink(ChildThemeColors.current.dark)))
                // Un SOS en cours passe avant tout. Une fois terminé, sa carte ne doit pas repousser
                // hors de l'écran le bouton qui rétablit la notification de supervision.
                if (sos.ended) topBanner()
                SosDetails(sos, actions, onSosCardVisible)
                Greeting(state, sky, avatar, onStyle, deviceButton)
                state.rules.evening?.let { message ->
                    fr.controleparental.child.ui.components.ChildCard { Text(message.text()) }
                }
                if (!sos.ended) topBanner()
            }
            SkyHorizon(sky, TodaySummary.ringFraction(state.today), flower = state.today.limitMinutes != null)
            Column(Modifier.fillMaxWidth().padding(horizontal = ScreenPadding).padding(bottom = ScreenPadding),
                verticalArrangement = Arrangement.spacedBy(BlockGap),
            ) {
                TodayDetails(state.today, state.rules.known)
                state.today.arrivals.forEach { arrival ->
                    ChildCard(Modifier.testTag("arrivee")) {
                        val h = arrival.minute / 60
                        val min = arrival.minute % 60
                        val time = if (min == 0) stringResource(R.string.arrival_hour, h)
                            else stringResource(R.string.arrival_time, h, min)
                        Text(stringResource(R.string.arrival_when, time), style = MaterialTheme.typography.titleMedium)
                        Text(if (arrival.showParisTime) stringResource(R.string.arrival_zone, arrival.name) else arrival.name,
                            color = ChildThemeColors.current.inkSecondary)
                    }
                }
                PlayCard(state.today, actions)
                if (state.supervisionVisible && TodaySummary.canFinish(state.today)) FinishEarly(state.today)
                state.extraTime?.let { ExtraTimeBlock(it, actions) }
                // Seul le message récent de cet appairage peut être mis en avant.
                state.messages.firstOrNull { it.id == state.highlightedMessageId }?.let { LastMessageCard(it, actions) }
                HomeCoranCard(onOpenCoran)
                if (young) {
                    TextButton(onClick = onOpenShared, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        Text(stringResource(R.string.home_young_shared_link), style = MaterialTheme.typography.labelMedium)
                    }
                } else {
                    val older = state.messages.count { it.id != state.highlightedMessageId }
                    if (older > 0) OlderMessages(older, actions)
                }
            }
            Spacer(Modifier.fillMaxWidth().height(1.dp).testTag("fin-accueil"))
        }
        SosSection(sos, actions, young, onReturnToTop = { scope.launch { scroll.scrollTo(0) } })
    }
}

/** La félicitation disparaît en quittant l’accueil. Aucun stockage ni action de supervision. */
@Composable
private fun FinishEarly(today: TodayUi) {
    var done by remember(today.localTime.toLocalDate(), today.play?.app?.pkg) { mutableStateOf(false) }
    val young = ChildThemeColors.current.young
    if (done) {
        Text(stringResource(if (young) R.string.finish_praise_young else R.string.finish_praise),
            modifier = Modifier.fillMaxWidth().testTag("bravo").semantics { liveRegion = LiveRegionMode.Polite },
            textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
    } else {
        TextButton(onClick = { done = true },
            modifier = Modifier.fillMaxWidth().heightIn(min = if (young) 56.dp else 48.dp).testTag("fini")) {
            Text(stringResource(R.string.finish_early))
        }
    }
}

@Composable
private fun Greeting(state: ChildUiState, sky: HomeSky, avatar: Avatar, onStyle: () -> Unit, deviceButton: @Composable () -> Unit) {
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
    val large = LocalDensity.current.fontScale >= 1.3f
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val photo = LocalIdentity.current?.photo
            val label = stringResource(R.string.style_avatar_button,
                stringResource(if (photo == null) avatar.title else R.string.profile_photo))
            val button = Modifier.testTag("accueil-style").clickable(role = Role.Button, onClick = onStyle)
                .semantics { contentDescription = label }
            if (photo == null) AvatarPicture(avatar, button)
            else Image(photo.asImageBitmap(), null, button.size(54.dp).clip(if (young) CircleShape else MaterialTheme.shapes.medium))
            Column(Modifier.weight(1f)) {
                if (!large) {
                    Text(greeting, color = ink, style = MaterialTheme.typography.headlineSmall)
                    HomeDateTime(now, ink)
                }
            }
            AppLogo(36.dp, lightLetters = c.dark || sky.evening)
            Box(Modifier.background(MaterialTheme.colorScheme.surface, CircleShape)) { deviceButton() }
        }
        if (large) {
            Text(greeting, color = ink, style = MaterialTheme.typography.headlineSmall)
            HomeDateTime(now, ink)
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

/** Le choix dépend de la place laissée par l'image et le logo, et du zoom du téléphone. */
@Composable
private fun HomeDateTime(now: LocalDateTime, ink: Color) {
    val locale = LocalConfiguration.current.locales[0]
    fun date(pattern: String) = now.format(DateTimeFormatter.ofPattern(pattern, locale))
        .replaceFirstChar { it.titlecase(locale) }
    val time = UiText.TimeOfDay(now.hour * 60 + now.minute).text()
    val full = stringResource(R.string.home_date_time, date(stringResource(R.string.home_date_format)), time)
    val style = MaterialTheme.typography.bodySmall
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(Modifier.testTag("date-accueil").clearAndSetSemantics { contentDescription = full }) {
        fun fits(text: String) = measurer.measure(text, style, softWrap = false).size.width <= constraints.maxWidth
        val label = if (fits(full)) full else {
            val shortDate = date(DateFormat.getBestDateTimePattern(locale, "EMMMd"))
            val compact = stringResource(R.string.home_date_time, shortDate, time)
            if (fits(compact)) compact else stringResource(R.string.home_date_time_stacked, shortDate, time)
        }
        Text(label, Modifier.testTag("date-affichee"), color = ink, style = style)
    }
}

@Composable
private fun TodayDetails(today: TodayUi, rulesKnown: Boolean) {
    val c = ChildThemeColors.current
    val limit = today.limitMinutes
    val left = today.remainingMinutes
    val pause = today.nextPauseMinuteOfDay
    if (limit == null && pause == null && (!rulesKnown || c.young)) return
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (limit != null) {
            // Une seule présentation, que le temps utilisé soit déjà connu ou non : seuls les mots changent.
            val remaining = left?.let { durationText(it).text() }
            val total = durationText(limit).text()
            val title = if (remaining == null) stringResource(R.string.home_computing)
                else stringResource(if (c.young) R.string.home_young_still else R.string.home_remaining, remaining)
            val under = stringResource(if (remaining == null) R.string.home_limit else R.string.home_total, total)
            val spoken = if (remaining == null) stringResource(R.string.home_computing_a11y, total)
                else stringResource(R.string.home_remaining_a11y, remaining, total)
            Column(
                Modifier.testTag("temps-restant").clearAndSetSemantics { contentDescription = spoken },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(title, style = MaterialTheme.typography.headlineLarge, textAlign = TextAlign.Center)
                Text(under, style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center)
            }
        } else if (rulesKnown && !c.young) {
            Text(stringResource(R.string.home_today_title), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.home_no_limit), textAlign = TextAlign.Center)
        }
        listOf(R.string.home_earlier_today to today.earlierMinutes, R.string.home_other_devices to today.otherDevicesMinutes)
            .forEach { (text, minutes) ->
                if (minutes != null) Text(stringResource(text, durationText(minutes).text()), style = MaterialTheme.typography.bodyMedium,
                    color = c.inkSecondary, textAlign = TextAlign.Center)
            }
        if (pause != null) {
            Row(
                Modifier.clip(MaterialTheme.shapes.medium).background(c.brandSoft).padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(ChildIcons.Moon, contentDescription = null, tint = c.brandDark, modifier = Modifier.size(22.dp))
                Spacer(Modifier.width(6.dp))
                Text(
                    stringResource(if (c.young) R.string.home_young_bedtime else R.string.home_next_pause, UiText.TimeOfDay(pause).text()),
                    style = if (c.young) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelMedium,
                    color = c.brandDark,
                )
            }
        }
    }
}

@Composable
internal fun LastMessageCard(message: ParentMessageUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    ChildCard(color = c.homeMessage, contentColor = c.onHomeCard, borderColor = null) {
        MessageHeading(message)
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

/** Si l'ancien message ne porte qu'une heure, ne pas inventer son jour. */
@Composable
private fun MessageHeading(message: ParentMessageUi) {
    val title = stringResource(R.string.parent_message_title)
    val stamp = message.sentWhen?.label() ?: message.minuteOfDay?.let { UiText.TimeOfDay(it).text() }
    val style = MaterialTheme.typography.labelMedium
    val measurer = rememberTextMeasurer()
    val gold = ChildThemeColors.current.gold
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // Les ornements laissent la priorité aux deux lignes, même sur un petit téléphone.
        fun width(text: String) = measurer.measure(text, style, softWrap = false).size.width
        val spare = constraints.maxWidth - maxOf(width(title), stamp?.let { width(it) } ?: 0)
        val room = with(LocalDensity.current) { spare.toDp() }
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (room >= 44.dp) {
                IconBadge(ChildIcons.Message, bg = gold, tint = ChildThemeColors.current.onGold, size = 34.dp, iconSize = 18.dp)
                Spacer(Modifier.width(10.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(title, Modifier.testTag("titre-message-accueil"), style = style)
                if (stamp != null) Text(stamp, Modifier.testTag("date-message-accueil"), style = style)
            }
            if (room >= 86.dp && LocalDensity.current.fontScale <= 1f) Zellige(gold)
        }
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
