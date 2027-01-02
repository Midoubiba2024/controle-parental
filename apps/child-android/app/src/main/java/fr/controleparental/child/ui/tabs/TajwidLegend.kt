package fr.controleparental.child.ui.tabs

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.coran.Tajwid
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.theme.ChildThemeColors
import fr.controleparental.child.ui.theme.ink

@Composable
internal fun RuleLabel(rule: Tajwid, details: Boolean = true) {
    val label = when (rule) {
        Tajwid.MADD_2 -> R.string.coran_madd2
        Tajwid.MADD_45 -> if (details) R.string.coran_muttasil else R.string.coran_madd45
        Tajwid.MUNFASIL -> R.string.coran_munfasil
        Tajwid.IDGHAM_PLAIN -> R.string.coran_merge_plain
        Tajwid.MUTAJANISAYN -> R.string.coran_mutajanisayn
        Tajwid.MUTAQARIBAYN -> R.string.coran_mutaqaribayn
        Tajwid.IDGHAM_SHAF -> R.string.coran_merge_lips
        Tajwid.IKHFA_SHAF -> R.string.coran_hide_lips
        Tajwid.WASL -> R.string.coran_wasl
        Tajwid.SOLAR -> R.string.coran_solar
        Tajwid.MADD_6 -> R.string.coran_madd6
        Tajwid.STOP -> R.string.coran_madd_stop
        Tajwid.GHUNNA -> R.string.coran_ghunna
        Tajwid.IDGHAM -> if (details) R.string.coran_merge_nose else R.string.coran_idgham
        Tajwid.IKHFA -> R.string.coran_ikhfa
        Tajwid.IQLAB -> R.string.coran_iqlab
        Tajwid.QALQALA -> R.string.coran_qalqala
        Tajwid.SILENT -> R.string.coran_silent
    }
    Text(
        stringResource(label), color = Color(rule.ink(ChildThemeColors.current.dark)),
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
    )
}

@Composable
internal fun TajwidLegend(
    enabled: Boolean,
    change: (Boolean) -> Unit,
    naturalMadd: Boolean,
    changeNaturalMadd: (Boolean) -> Unit,
    close: () -> Unit,
) {
    val details = rememberSaveable { mutableStateOf(false) }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).readableWidth()
        .padding(horizontal = ScreenPadding).testTag("coran-legende")) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.coran_tajwid), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = close, modifier = Modifier.testTag("coran-fermer-legende")) {
                Text(stringResource(R.string.coran_legend_close))
            }
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = ScreenPadding),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val label = stringResource(R.string.coran_colors)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                Switch(enabled, change, Modifier.testTag("coran-couleurs").semantics { contentDescription = label })
            }
            val naturalLabel = stringResource(R.string.coran_natural_madd)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(naturalLabel, style = MaterialTheme.typography.titleSmall)
                    Text(stringResource(R.string.coran_natural_madd_hint), style = MaterialTheme.typography.bodySmall)
                }
                Switch(
                    checked = naturalMadd,
                    onCheckedChange = changeNaturalMadd,
                    enabled = enabled,
                    modifier = Modifier.testTag("coran-madd-naturel").semantics { contentDescription = naturalLabel },
                )
            }
            Text(stringResource(R.string.coran_legend_hint), style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = { details.value = !details.value }, modifier = Modifier.testTag("coran-details")) {
                Text(stringResource(if (details.value) R.string.coran_families else R.string.coran_details))
            }
            val families = listOf(Tajwid.MADD_2, Tajwid.STOP, Tajwid.MADD_45, Tajwid.MADD_6, Tajwid.GHUNNA,
                Tajwid.IDGHAM, Tajwid.IKHFA, Tajwid.IQLAB, Tajwid.QALQALA, Tajwid.SILENT)
            for (rule in if (details.value) Tajwid.entries else families) RuleLabel(rule, details.value)
        }
    }
}
