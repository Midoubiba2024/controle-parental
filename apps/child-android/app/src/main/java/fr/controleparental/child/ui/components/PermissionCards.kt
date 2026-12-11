package fr.controleparental.child.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.model.PermissionKind
import fr.controleparental.child.ui.model.PermissionUi
import fr.controleparental.child.ui.model.PillStyle
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/**
 * Carte d'une autorisation : titre, état (« ✓ accordé » / « non accordé » / état
 * particulier) sur la même ligne, explication, bouton vers le réglage Android
 * (désactivé une fois accordé, comme avant le LOT 16).
 */
@Composable
fun PermissionCard(item: PermissionUi, actions: ChildActions) {
    ChildCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(item.title.text(), style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Pill(
                item.statusLabel?.text()
                    ?: stringResource(if (item.granted) R.string.permission_granted else R.string.permission_not_granted),
                if (item.granted) PillStyle.SUCCESS else PillStyle.WARNING,
            )
        }
        Text(item.explanation.text(), style = MaterialTheme.typography.bodySmall, color = ChildThemeColors.current.inkSecondary)
        CardButton(item.actionLabel.text(), onClick = { actions.permissionAction(item.kind) }, enabled = !item.granted)
        // LOT 13b : écran dédié du filtrage (état réel, « Réactiver », sites bloqués, demandes).
        if (item.kind == PermissionKind.FILTER) {
            TextButton(onClick = { actions.openFilterScreen() }, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(stringResource(R.string.filter_screen_open), style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

/** Carte verte « Tout fonctionne » (toutes les autorisations nécessaires accordées). */
@Composable
fun AllGoodCard(requiredCount: Int, detailShown: Boolean, onToggleDetail: () -> Unit) {
    val c = ChildThemeColors.current
    ChildCard(color = c.success, contentColor = c.onSuccess, borderColor = null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(44.dp).clip(CircleShape).background(c.onSuccess),
                contentAlignment = Alignment.Center,
            ) { Icon(ChildIcons.Check, contentDescription = null, tint = c.success, modifier = Modifier.size(26.dp)) }
            Spacer(Modifier.width(14.dp))
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(stringResource(R.string.settings_all_ok_title), style = MaterialTheme.typography.titleLarge)
                Text(
                    pluralStringResource(R.plurals.settings_all_ok_text, requiredCount, requiredCount),
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Normal),
                )
            }
        }
        OutlinedButton(
            onClick = onToggleDetail,
            modifier = Modifier.heightIn(min = 48.dp),
            shape = RoundedCornerShape(12.dp),
            border = androidx.compose.foundation.BorderStroke(2.dp, c.onSuccess),
            colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(contentColor = c.onSuccess),
        ) {
            Text(
                stringResource(if (detailShown) R.string.settings_hide_detail else R.string.settings_show_detail),
                style = MaterialTheme.typography.labelMedium,
            )
        }
    }
}

/** #36 — « Un réglage est grisé ? » : seulement quand elle sert (RestrictedSettings). */
@Composable
fun RestrictedSettingsCard(actions: ChildActions) {
    val c = ChildThemeColors.current
    ChildCard(color = c.warningBg, contentColor = c.warningInk, borderColor = null, modifier = Modifier.testTag("reglage-grise-carte")) {
        CardTitle(stringResource(R.string.restricted_settings_title), ChildIcons.Alert, color = c.warningInk)
        Text(stringResource(R.string.restricted_settings_explanation), style = MaterialTheme.typography.bodySmall)
        CardButton(stringResource(R.string.open_app_info), onClick = { actions.openAppInfo() })
    }
}

/**
 * LOT 24 — Même aide, en lien discret REPLIÉ (toutes les autorisations nécessaires sont
 * accordées) : rien d'orange sous « Tout fonctionne » ; un appui déplie l'explication et
 * le bouton « Ouvrir les infos de l'application ».
 */
@Composable
fun RestrictedSettingsLink(actions: ChildActions) {
    var open by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().testTag("reglage-grise-lien")) {
        TextButton(onClick = { open = !open }, modifier = Modifier.heightIn(min = 48.dp)) {
            Text(stringResource(R.string.restricted_settings_title), style = MaterialTheme.typography.labelMedium)
        }
        if (open) {
            Text(stringResource(R.string.restricted_settings_explanation), style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = { actions.openAppInfo() }, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(stringResource(R.string.open_app_info), style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

/** Titre de groupe dans « Réglages » (À corriger, Facultatif, Déjà activé…). */
@Composable
fun GroupTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.fillMaxWidth())
}
