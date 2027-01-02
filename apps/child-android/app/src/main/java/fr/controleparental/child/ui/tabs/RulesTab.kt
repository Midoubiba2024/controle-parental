package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.attention.MessageReader
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.CardTitle
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.Pill
import fr.controleparental.child.ui.components.ScreenHeader
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.SectionDivider
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.PillStyle
import fr.controleparental.child.ui.model.RuleRow
import fr.controleparental.child.ui.model.RulesUi
import fr.controleparental.child.ui.model.RulesSummary
import fr.controleparental.child.ui.components.ListenButton
import fr.controleparental.child.ui.components.ListenIconButton
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/** Onglet « Mes règles » — maquette Regles.dc.html, d'après les règles réelles. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RulesTab(rules: RulesUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        ScreenHeader(stringResource(R.string.rules_screen_title), stringResource(R.string.rules_subtitle))
        rules.evening?.let { message ->
            ChildCard(color = c.tealSoft, contentColor = c.tealInk) { Text(message.text()) }
        }
        if (rules.reading.isNotEmpty()) {
            ListenButton("rules:today", UiText.Joined(rules.reading, R.string.rules_read_separator).text(),
                Modifier.fillMaxWidth(), R.string.rules_listen_today, "regles-jour")
        }
        if (!rules.known) {
            ChildCard { Text(stringResource(R.string.rules_unknown)) }
        } else if (rules.empty) {
            ChildCard { Text(stringResource(R.string.rules_none), style = MaterialTheme.typography.bodyMedium) }
        }
        if (rules.screenTime.isNotEmpty()) {
            ChildCard {
                CardTitle(stringResource(R.string.rules_screen_time_title), ChildIcons.Clock, iconBg = c.tealSoft, iconTint = c.tealInk)
                rules.screenTime.forEachIndexed { index, row ->
                    if (index > 0) SectionDivider()
                    ReadRow("time-$index", RulesSummary.spoken(row), lineName(row)) { RuleLine(row) }
                }
                rules.screenTimeNotes.forEachIndexed { index, it ->
                    ReadRow("bonus-$index", it, it) {
                        Text(it.text(), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
                    }
                }
            }
        }
        if (rules.schedules.isNotEmpty()) {
            ChildCard {
                CardTitle(stringResource(R.string.rules_schedules_title), ChildIcons.Calendar, iconBg = c.nightBg, iconTint = c.nightInk)
                rules.schedules.forEachIndexed { index, row ->
                    if (index > 0) SectionDivider()
                    ReadRow("schedule-$index", RulesSummary.spoken(row), lineName(row)) { RuleLine(row) }
                }
            }
        }
        if (rules.apps.isNotEmpty()) {
            ChildCard {
                CardTitle(stringResource(R.string.rules_apps_title), ChildIcons.Apps, iconBg = c.brandSoft, iconTint = c.brandDark)
                rules.apps.forEachIndexed { index, row ->
                    if (index > 0) SectionDivider()
                    ReadRow("app-$index", RulesSummary.spoken(row), lineName(row)) {
                        RuleLine(row)
                        row.detail?.let { Text(it.text(), style = MaterialTheme.typography.bodyMedium, color = c.inkSecondary) }
                    }
                }
            }
        }
        if (rules.alwaysAllowed.isNotEmpty()) {
            ChildCard {
                CardTitle(stringResource(R.string.rules_always_title), ChildIcons.CheckCircle, iconBg = c.successSoft, iconTint = c.successInk)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    rules.alwaysAllowed.forEachIndexed { index, row ->
                        ReadRow("always-$index", RulesSummary.spoken(row), lineName(row), fill = false) {
                            Pill(row.label.text(), PillStyle.SUCCESS)
                            row.detail?.let { Text(it.text(), style = MaterialTheme.typography.bodyMedium, color = c.inkSecondary) }
                        }
                    }
                }
            }
        }
        if (rules.others.isNotEmpty()) {
            ChildCard {
                CardTitle(stringResource(R.string.rules_other_title), ChildIcons.Info, iconBg = c.neutralBg, iconTint = c.neutralInk)
                rules.others.forEachIndexed { index, line ->
                    ReadRow("other-$index", line, line) {
                        Text(stringResource(R.string.mydata_list_item, line.text()), style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
        rules.filter?.let { filter ->
            ChildCard {
                val state = if (filter.on) R.string.rules_filter_on else R.string.rules_filter_off
                ReadRow("filter", RulesSummary.filterSpoken(filter), UiText.Joined(
                    listOf(UiText.Res(R.string.filter_screen_title), UiText.Res(state)))) {
                    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                        verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        CardTitle(stringResource(R.string.filter_screen_title), ChildIcons.Globe, iconBg = c.tealSoft, iconTint = c.tealInk)
                        Pill(stringResource(state), if (filter.on) PillStyle.SUCCESS else PillStyle.WARNING,
                            Modifier.align(Alignment.CenterVertically))
                    }
                }
                if (filter.hint.isNotEmpty()) {
                    Text(UiText.Joined(filter.hint, R.string.sentence_separator).text(), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
                }
                OutlinedButton(
                    onClick = { actions.openFilterScreen() },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    shape = RoundedCornerShape(14.dp),
                ) {
                    Text(stringResource(R.string.filter_screen_open), style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        Text(
            stringResource(R.string.rules_footer, Config.EMERGENCY_NUMBER),
            style = MaterialTheme.typography.bodySmall,
            color = c.inkSecondary,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** Nom et valeur d'une ligne, pour que TalkBack dise quel haut-parleur on touche. */
private fun lineName(row: RuleRow): UiText = UiText.Joined(listOf(row.label, row.value))

/** Une ligne de règle et, à sa droite, son petit haut-parleur. */
@Composable
private fun ReadRow(id: String, spoken: UiText, name: UiText, fill: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    val messageId = "rules:$id"
    val reader by MessageReader.state.collectAsState()
    Column(if (fill) Modifier.fillMaxWidth() else Modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f, fill = fill), verticalArrangement = Arrangement.spacedBy(4.dp), content = content)
            Spacer(Modifier.width(4.dp))
            ListenIconButton(messageId, spoken.text(), name.text(), tag = "regle-$id")
        }
        // Une icône seule ne peut pas dire que la voix manque : la phrase reste écrite.
        if (reader.of(messageId) == MessageReader.Phase.UNAVAILABLE) {
            Text(stringResource(MessageReader.labelRes(MessageReader.Phase.UNAVAILABLE)),
                style = MaterialTheme.typography.bodySmall, color = ChildThemeColors.current.inkSecondary)
        }
    }
}

/** La valeur passe sous le libellé quand la place manque : rien n'est coupé en grands caractères. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RuleLine(row: RuleRow) {
    val c = ChildThemeColors.current
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(row.label.text(), style = MaterialTheme.typography.bodyMedium,
            color = if (row.pill == null) c.inkSecondary else Color.Unspecified,
            modifier = Modifier.padding(end = 10.dp).align(Alignment.CenterVertically))
        if (row.pill != null) {
            Pill(row.value.text(), row.pill, Modifier.align(Alignment.CenterVertically))
        } else {
            Text(row.value.text(), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.ExtraBold),
                modifier = Modifier.align(Alignment.CenterVertically))
        }
    }
    if (row.pill == null) {
        row.detail?.let { Text(it.text(), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary) }
    }
}
