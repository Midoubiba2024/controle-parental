package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.sync.DeviceWakeClient
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.AllGoodCard
import fr.controleparental.child.ui.components.AppLogo
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.CardTitle
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.GroupTitle
import fr.controleparental.child.ui.components.IconBadge
import fr.controleparental.child.ui.components.LabelValueRow
import fr.controleparental.child.ui.components.PermissionCard
import fr.controleparental.child.ui.components.Pill
import fr.controleparental.child.ui.components.RestrictedSettingsCard
import fr.controleparental.child.ui.components.RestrictedSettingsLink
import fr.controleparental.child.ui.components.SectionDivider
import fr.controleparental.child.ui.components.VersionLine
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.PillStyle
import fr.controleparental.child.ui.model.RestrictedSettings
import fr.controleparental.child.ui.components.ScreenHeader
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.model.PermissionGroups
import fr.controleparental.child.ui.model.SettingsUi
import fr.controleparental.child.ui.mydata.CallConsentCard
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/**
 * Onglet « Réglages » — maquette Reglages.dc.html. Autorisations REGROUPÉES
 * ([PermissionGroups]) : une carte verte « Tout fonctionne » quand tout le nécessaire
 * est accordé, sinon d'abord les seules cartes à corriger ; rien n'est caché, le détail
 * se déplie. Puis le téléphone (mode, version), l'affichage et l'aide.
 */
@Composable
fun SettingsTab(settings: SettingsUi, reinforced: Boolean, actions: ChildActions, large: Boolean, onStyle: () -> Unit) {
    val c = ChildThemeColors.current
    val groups = PermissionGroups.of(settings.permissions)
    var detail by rememberSaveable { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            AppLogo(64.dp)
            ScreenHeader(stringResource(R.string.settings_screen_title), stringResource(R.string.settings_subtitle))
        }

        val status = settings.reinforcedStatus
        if (status.isDeviceOwner) {
            ChildCard(modifier = Modifier.testTag("carte-mode-renforce")) {
                CardTitle(stringResource(R.string.reinforced_title), ChildIcons.Lock, iconBg = c.tealSoft, iconTint = c.tealInk)
                Text(stringResource(R.string.reinforced_notice))
                if (status.setup) Text(stringResource(R.string.reinforced_setup))
                status.suspended?.let { Text(stringResource(R.string.reinforced_suspended, it)) }
                val protections = buildList {
                    add(R.string.reinforced_protection_uninstall to status.uninstallProtected)
                    if (android.os.Build.VERSION.SDK_INT >= 30) add(R.string.reinforced_control to status.userControlProtected)
                    add(R.string.reinforced_protection_settings to status.settingsLocked)
                    add(R.string.reinforced_protection_vpn to status.alwaysOnVpn)
                }
                protections.forEach { (label, active) ->
                    Text(stringResource(if (active) R.string.reinforced_yes else R.string.reinforced_no, stringResource(label)))
                }
                Text(stringResource(R.string.reinforced_exit), style = MaterialTheme.typography.bodySmall)
            }
        }
        if (groups.allRequiredGranted) {
            AllGoodCard(groups.requiredCount, detail) { detail = !detail }
        } else {
            GroupTitle(pluralStringResource(R.plurals.settings_to_fix_title, groups.toFix.size, groups.toFix.size))
        }
        val restricted = RestrictedSettings.display(settings.showRestrictedSettings, groups.allRequiredGranted)
        if (restricted == RestrictedSettings.Display.CARD) RestrictedSettingsCard(actions)
        groups.toFix.forEach { PermissionCard(it, actions) }

        if (groups.optionalMissing.isNotEmpty()) {
            GroupTitle(stringResource(R.string.settings_optional_title))
            groups.optionalMissing.forEach { PermissionCard(it, actions) }
        }

        if (groups.granted.isNotEmpty()) {
            if (!groups.allRequiredGranted) {
                OutlinedButton(
                    onClick = { detail = !detail },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("autorisations-detail"),
                ) {
                    Text(
                        pluralStringResource(
                            if (detail) R.plurals.settings_granted_hide else R.plurals.settings_granted_show,
                            groups.granted.size, groups.granted.size,
                        ),
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
            }
            if (detail) {
                GroupTitle(stringResource(R.string.settings_granted_title))
                groups.granted.forEach { PermissionCard(it, actions) }
            }
        }

        // LOT 24 — tout le nécessaire est accordé : l'aide n'est plus qu'un lien discret replié.
        if (restricted == RestrictedSettings.Display.LINK) RestrictedSettingsLink(actions)

        settings.calls?.let { CallConsentCard(it, actions) }
        ChildCard {
            CardTitle(stringResource(R.string.settings_phone_title), ChildIcons.Smartphone, iconBg = c.tealSoft, iconTint = c.tealInk)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.supervision_level_label),
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.inkSecondary,
                    modifier = Modifier.weight(1f),
                )
                Pill(
                    stringResource(if (reinforced) R.string.supervision_level_reinforced else R.string.supervision_level_standard),
                    if (reinforced) PillStyle.TEAL else PillStyle.SUCCESS,
                )
            }
            SectionDivider()
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.settings_wake_label),
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.inkSecondary,
                    modifier = Modifier.weight(1f),
                )
                val (wakeTextRes, wakeStyle) = when (settings.wakeStatus) {
                    DeviceWakeClient.WakeStatus.Active -> R.string.settings_wake_active to PillStyle.SUCCESS
                    DeviceWakeClient.WakeStatus.Pending -> R.string.settings_wake_pending to PillStyle.TEAL
                    is DeviceWakeClient.WakeStatus.Unavailable -> R.string.settings_wake_unavailable to PillStyle.WARNING
                }
                Pill(stringResource(wakeTextRes), wakeStyle)
            }
            if (settings.wakeStatus is DeviceWakeClient.WakeStatus.Unavailable) {
                val reasonRes = when (settings.wakeStatus.reason) {
                    DeviceWakeClient.UnavailableReason.SERVER_NOT_READY -> R.string.settings_wake_reason_server
                    DeviceWakeClient.UnavailableReason.NO_GOOGLE_PLAY_SERVICES -> R.string.settings_wake_reason_gms
                    DeviceWakeClient.UnavailableReason.GOOGLE_TIMEOUT -> R.string.settings_wake_reason_google_timeout
                    DeviceWakeClient.UnavailableReason.NO_DISTRIBUTOR -> R.string.settings_wake_reason_distributor
                    DeviceWakeClient.UnavailableReason.ENDPOINT_REJECTED -> R.string.settings_wake_reason_rejected
                    DeviceWakeClient.UnavailableReason.NETWORK -> R.string.settings_wake_reason_network
                    DeviceWakeClient.UnavailableReason.VAPID_REQUIRED,
                    DeviceWakeClient.UnavailableReason.ACTION_REQUIRED,
                    DeviceWakeClient.UnavailableReason.INTERNAL_ERROR -> R.string.settings_wake_reason_internal
                }
                Text(
                    stringResource(reasonRes),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.inkSecondary,
                )
            }
            SectionDivider()
            LabelValueRow(stringResource(R.string.settings_version), settings.versionName)
        }

        ChildCard {
            CardTitle(stringResource(R.string.settings_display_title), ChildIcons.Text, iconBg = c.neutralBg, iconTint = c.neutralInk)
            LabelValueRow(stringResource(R.string.settings_text_size), stringResource(if (large) R.string.style_large else R.string.settings_text_size_value))
            TextButton(onClick = onStyle, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("appareil-style")) {
                Text(stringResource(R.string.style_title))
            }
        }

        HelpCard()
        // LOT 24 — version et date d'édition tout en bas : celles de l'APK (l'application parent a son propre numéro).
        VersionLine(settings.versionCode, settings.buildTime, Modifier.fillMaxWidth().padding(top = 4.dp), TextAlign.Center)
    }
}

/** « Comment ça marche ? » : un appui déplie l'aide (SOS, pause, partage, réglages). */
@Composable
private fun HelpCard() {
    val c = ChildThemeColors.current
    var open by rememberSaveable { mutableStateOf(false) }
    ChildCard {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Button) { open = !open },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconBadge(ChildIcons.Help, bg = c.brandSoft, tint = c.brandDark, size = 34.dp, iconSize = 18.dp)
            Spacer(Modifier.width(10.dp))
            Text(
                stringResource(R.string.settings_help_how),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                modifier = Modifier.weight(1f),
            )
            Icon(if (open) ChildIcons.ChevronUp else ChildIcons.ChevronDown, contentDescription = null, tint = c.inkSecondary)
        }
        if (open) {
            listOf(
                stringResource(R.string.sos_intro, Config.EMERGENCY_NUMBER),
                stringResource(R.string.settings_help_pause),
                stringResource(R.string.settings_help_shared),
                stringResource(R.string.settings_help_settings),
            ).forEachIndexed { idx, line ->
                if (idx > 0) SectionDivider()
                Text(line, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
