package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.CardTitle
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.IconBadge
import fr.controleparental.child.ui.components.NeutralChip
import fr.controleparental.child.ui.components.Pill
import fr.controleparental.child.ui.components.ScreenHeader
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.SectionDivider
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.PillStyle
import fr.controleparental.child.ui.model.SafetyUi
import fr.controleparental.child.ui.model.SharedIcon
import fr.controleparental.child.ui.model.SharedItemUi
import fr.controleparental.child.ui.model.SharedItems
import fr.controleparental.child.ui.model.SharedUi
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.mydata.ComplianceUi
import fr.controleparental.child.ui.mydata.RightsSection
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/**
 * Onglet « Partagé » — « Ce que voient tes parents » (maquette Partage.dc.html).
 * Transparence (RGPD art. 12-13, CNIL) : chaque donnée visible dans la console parent
 * est annoncée, d'après les réglages RÉELS ; un appui sur une ligne déplie son détail
 * complet (le texte de l'ancien écran « Mes données », mot pour mot).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SharedTab(shared: SharedUi, actions: ChildActions, compliance: ComplianceUi = ComplianceUi(), onOpenDevice: () -> Unit = {}) {
    val c = ChildThemeColors.current
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        // « Mes données » : le nom que donnent les notices légales et la console à cet écran.
        ScreenHeader(stringResource(R.string.mydata_title), stringResource(R.string.shared_screen_title))
        Text(stringResource(R.string.amana_supervision), style = MaterialTheme.typography.labelMedium)
        Text(stringResource(R.string.mydata_intro), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)

        ChildCard(color = c.successSoft, contentColor = c.successInk, borderColor = null, radius = 18.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(ChildIcons.Lock, contentDescription = null, modifier = Modifier.size(26.dp))
                Spacer(Modifier.width(12.dp))
                Text(stringResource(R.string.shared_never_banner), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold))
            }
        }

        if (shared.week.isNotEmpty()) {
            ChildCard {
                CardTitle(stringResource(R.string.week_title), ChildIcons.Calendar, iconBg = c.tealSoft, iconTint = c.tealInk)
                shared.week.forEach { Text(it.text(), style = MaterialTheme.typography.bodyMedium) }
                Text(stringResource(R.string.week_same), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
            }
        }

        ChildCard {
            CardTitle(stringResource(R.string.shared_see_title), ChildIcons.Eye, iconBg = c.brandSoft, iconTint = c.brandDark)
            shared.items.forEachIndexed { index, item ->
                if (index > 0) SectionDivider()
                SharedRow(item)
            }
        }

        ChildCard {
            CardTitle(stringResource(R.string.shared_never_title), ChildIcons.Lock, iconBg = c.successSoft, iconTint = c.successInk)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(
                    R.string.shared_never_messages, R.string.shared_never_photos, R.string.shared_never_camera,
                    R.string.shared_never_micro, R.string.shared_never_screen,
                ).forEach { NeutralChip(stringResource(it)) }
            }
            Text(stringResource(R.string.never_shared), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
        }

        ChildCard(color = c.neutralBg, contentColor = c.neutralInk, borderColor = null, radius = 18.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(ChildIcons.Send, contentDescription = null, modifier = Modifier.size(22.dp))
                Spacer(Modifier.width(10.dp))
                Text(
                    SharedItems.lastUploadText(shared.lastUploadAtMs, shared.nowMs).text(),
                    style = MaterialTheme.typography.labelMedium,
                )
            }
            // UNE seule fréquence à la fois, celle du moment. LOT 17 : celle choisie par les parents ;
            // LOT 30 : pendant que la console d'un parent est ouverte, « environ chaque minute » la
            // remplace (DirectMode.SHOW_LIVE_LINE).
            Text(
                if (shared.directNow) stringResource(R.string.report_direct_now)
                else SharedItems.reportCadenceText(shared.reportIntervalMin).text(),
                style = MaterialTheme.typography.bodyMedium,
            )
            // LOT 30 — toujours affichée : l'enfant sait que le rythme change, console ouverte ou non.
            Text(stringResource(R.string.report_direct_rule), style = MaterialTheme.typography.bodyMedium)
            // Contenu EXACT de ce qui part (journal d'appels seulement s'il est collecté).
            Text(
                stringResource(if (shared.reportIncludesCalls) R.string.report_cadence_contents_calls else R.string.report_cadence_contents),
                style = MaterialTheme.typography.bodySmall,
            )
            Text(stringResource(R.string.report_cadence_exceptions), style = MaterialTheme.typography.bodySmall)
            Text(stringResource(R.string.report_cadence_sleep), style = MaterialTheme.typography.bodySmall)
        }

        // LOT 21 — ton avis, « Mon journal », « Mes demandes », notes sur l'âge. Avant la carte
        // bien-être, qui reste la dernière de l'onglet (comme avant ce lot).
        RightsSection(compliance, actions, onOpenDevice)

        shared.safety?.let { SafetySection(it, actions) }

        Text(stringResource(R.string.rights_footer), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
    }
}

private fun iconFor(icon: SharedIcon): ImageVector = when (icon) {
    SharedIcon.USAGE -> ChildIcons.Clock
    SharedIcon.APPS -> ChildIcons.Apps
    SharedIcon.DEVICE -> ChildIcons.Smartphone
    SharedIcon.LOCATION -> ChildIcons.MapPin
    SharedIcon.MAP -> ChildIcons.MapPin
    SharedIcon.SOS -> ChildIcons.Sos
    SharedIcon.ZONES -> ChildIcons.Home
    SharedIcon.CALLS -> ChildIcons.Phone
    SharedIcon.FILTER -> ChildIcons.Globe
    SharedIcon.WEB_LOG -> ChildIcons.Globe
    SharedIcon.SAFETY -> ChildIcons.Heart
    SharedIcon.REQUESTS -> ChildIcons.PlusCircle
    SharedIcon.MESSAGES -> ChildIcons.Message
    SharedIcon.ALERTS -> ChildIcons.Bell
    SharedIcon.EXPORT -> ChildIcons.File
    SharedIcon.RETENTION -> ChildIcons.Calendar
    SharedIcon.JOURNAL -> ChildIcons.Rules
    SharedIcon.MAJORITY -> ChildIcons.Info
}

/** Ligne « titre + résumé » ; un appui déplie le texte détaillé (cible ≥ 48 dp). */
@Composable
private fun SharedRow(item: SharedItemUi) {
    val c = ChildThemeColors.current
    var open by rememberSaveable(item.icon, item.title) { mutableStateOf(false) }
    val state = stringResource(if (open) R.string.shared_detail_open else R.string.shared_detail_closed)
    Column(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(role = Role.Button) { open = !open }
            .semantics { stateDescription = state },
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconBadge(iconFor(item.icon), bg = c.tealSoft, tint = c.tealInk, size = 34.dp, iconSize = 18.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(item.title.text(), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold))
                Text(item.summary.text(), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
            }
            Icon(
                if (open) ChildIcons.ChevronUp else ChildIcons.ChevronDown,
                contentDescription = null,
                tint = c.inkSecondary,
                modifier = Modifier.size(22.dp),
            )
        }
        if (open) {
            Text(
                item.detail.text(),
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(start = 46.dp, top = 6.dp, bottom = 4.dp),
            )
        }
    }
}

/**
 * Analyse de bien-être (profils préado / ado) : carte DÉDIÉE — l'ado peut TOUJOURS
 * ouvrir les réglages pour ACCORDER ou RETIRER l'accès (contrôle réel), et mettre une
 * pause. Visibilité mutuelle : il voit SES propres signaux (catégorie, gravité, date).
 */
@Composable
private fun SafetySection(safety: SafetyUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    ChildCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { CardTitle(stringResource(R.string.safety_title), ChildIcons.Heart) }
            Spacer(Modifier.width(8.dp))
            Pill(
                stringResource(
                    when {
                        !safety.analysisEnabled -> R.string.safety_status_not_enabled
                        safety.pauseActive -> R.string.safety_status_paused
                        safety.listenerEnabled -> R.string.safety_status_active
                        else -> R.string.safety_status_needs_access
                    },
                ),
                if (safety.analysisEnabled && safety.listenerEnabled && !safety.pauseActive) PillStyle.SUCCESS else PillStyle.WARNING,
            )
        }
        Text(
            stringResource(
                if (safety.analysisEnabled && safety.listenerEnabled && !safety.pauseActive) R.string.safety_explanation_active
                else R.string.safety_explanation_inactive,
            ),
            style = MaterialTheme.typography.bodySmall,
            color = c.inkSecondary,
        )
        Button(onClick = { actions.openNotificationAccess() }, modifier = Modifier.heightIn(min = 48.dp)) {
            Text(
                stringResource(if (safety.listenerEnabled) R.string.safety_manage_access else R.string.permission_enable_in_settings),
                style = MaterialTheme.typography.labelMedium,
            )
        }
        if (safety.analysisEnabled) {
            // LOT 36 — la réponse à l'appui (nouvel état, ou échec) est aussi lue par le lecteur d'écran.
            val live = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
            Text(
                stringResource(if (safety.pauseActive) R.string.safety_pause_active else R.string.safety_pause_hint),
                style = MaterialTheme.typography.bodySmall,
                color = c.inkSecondary,
                modifier = live,
            )
            // Au-dessus du bouton : là où l'enfant regarde, même s'il est tout en bas de l'écran.
            safety.failure?.let {
                Text(
                    stringResource(it),
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.error,
                    modifier = live.testTag("pause-echec"),
                )
            }
            Button(
                onClick = { actions.toggleSafetyPause() },
                enabled = !safety.busy,
                // « Envoi… » se lit bien (le gris habituel d'un bouton désactivé est trop pâle).
                colors = ButtonDefaults.buttonColors(disabledContainerColor = c.neutralBg, disabledContentColor = c.neutralInk),
                modifier = Modifier.heightIn(min = 48.dp).testTag("pause-bouton"),
            ) {
                Text(
                    stringResource(
                        when {
                            safety.busy -> R.string.safety_pause_sending
                            safety.pauseActive -> R.string.safety_resume
                            else -> R.string.safety_pause
                        },
                    ),
                    style = MaterialTheme.typography.labelMedium,
                )
            }
        }
    }
    if (safety.signals.isNotEmpty()) {
        ChildCard {
            CardTitle(stringResource(R.string.safety_mutual_title))
            safety.signals.take(20).forEach { s ->
                val category = stringResource(s.category)
                val severity = stringResource(s.severity)
                Text(
                    if (s.day.isNotBlank()) stringResource(R.string.safety_signal_line_dated, category, severity, s.day)
                    else stringResource(R.string.safety_signal_line, category, severity),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            Text(stringResource(R.string.safety_mutual_footer), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
        }
    }
}
