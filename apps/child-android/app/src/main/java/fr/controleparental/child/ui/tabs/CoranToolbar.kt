package fr.controleparental.child.ui.tabs

import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.coran.Sura
import fr.controleparental.child.coran.Tajwid
import fr.controleparental.child.enforce.DialerIntent
import fr.controleparental.child.ui.components.SectionDivider
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import fr.controleparental.child.ui.theme.ink

private val edge = RoundedCornerShape(14.dp)

@Composable
internal fun FullHeader(ui: CoranUi, sura: Sura, page: Int?, actions: CoranActions, exit: () -> Unit) {
    val c = ChildThemeColors.current
    val context = LocalContext.current
    val number = Config.EMERGENCY_NUMBER
    val emergency = stringResource(R.string.sos_call_emergency, number)
    val colorState = stringResource(if (ui.colors) R.string.coran_colors_on else R.string.coran_colors_off)
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp)) {
        val compact = maxWidth < 310.dp || LocalDensity.current.fontScale > 1.25f
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Button(
                onClick = exit, modifier = Modifier.heightIn(min = 48.dp).testTag("coran-sortir"),
                shape = edge, contentPadding = PaddingValues(horizontal = 10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = c.gold, contentColor = c.onGold),
            ) {
                if (!compact) {
                    Canvas(Modifier.size(14.dp)) {
                        drawLine(c.onGold, Offset.Zero, Offset(size.width, size.height), 2.dp.toPx(), StrokeCap.Round)
                        drawLine(c.onGold, Offset(0f, size.height), Offset(size.width, 0f), 2.dp.toPx(), StrokeCap.Round)
                    }
                    Spacer(Modifier.width(6.dp))
                }
                Text(stringResource(R.string.coran_exit), style = MaterialTheme.typography.labelMedium)
            }
            TextButton(
                onClick = {
                    actions.stop()
                    AttentionCoordinator.onDialerOpening()
                    if (!DialerIntent.open(context, number)) {
                        Toast.makeText(context, context.getString(R.string.block_emergency_not_opened, number), Toast.LENGTH_LONG).show()
                    }
                },
                modifier = Modifier.heightIn(min = 48.dp).testTag("coran-urgence").semantics { contentDescription = emergency },
                contentPadding = PaddingValues(horizontal = 6.dp),
            ) {
                Icon(ChildIcons.Phone, null, Modifier.size(18.dp), tint = c.sosText)
                Spacer(Modifier.width(4.dp))
                Text(number, style = MaterialTheme.typography.labelMedium, color = c.sosText)
            }
            if (ui.listening.active) IconButton(onClick = actions::stop) {
                Icon(ChildIcons.Stop, stringResource(R.string.coran_stop))
            }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
                if (!compact) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(sura.phonetic, style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.width(6.dp))
                        Text(sura.arabic, style = arabic(21), maxLines = 1)
                    }
                }
                if (ui.timer) ReadingTime()
                else if (page != null) Text(
                    if (compact) stringResource(R.string.coran_number_total, page)
                    else stringResource(R.string.coran_header_page, page, colorState),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.inkSecondary, maxLines = 1, modifier = Modifier.semantics { stateDescription = colorState },
                )
            }
        }
    }
    SectionDivider()
}

@Composable
internal fun ExpandButton(wide: Boolean, expand: () -> Unit) {
    val label = stringResource(R.string.coran_full)
    val c = ChildThemeColors.current
    TextButton(onClick = expand, contentPadding = PaddingValues(0.dp),
        modifier = Modifier.heightIn(min = 48.dp).width(if (wide) 118.dp else 48.dp)
            .testTag("coran-grand").semantics { contentDescription = label }) {
        Canvas(Modifier.size(18.dp)) {
            for (x in listOf(0f, size.width)) for (y in listOf(0f, size.height)) {
                val point = Offset(x, y)
                drawLine(c.inkSecondary, point, Offset(x * 0.4f + size.width * 0.3f, y), 2.dp.toPx(), StrokeCap.Round)
                drawLine(c.inkSecondary, point, Offset(x, y * 0.4f + size.height * 0.3f), 2.dp.toPx(), StrokeCap.Round)
            }
        }
        if (wide) {
            Spacer(Modifier.width(8.dp))
            Text(label, style = MaterialTheme.typography.labelMedium)
        }
    }
}

@Composable
internal fun BookToolbar(
    ui: CoranUi, actions: CoranActions, wide: Boolean,
    expand: () -> Unit, legend: () -> Unit, zoom: @Composable RowScope.() -> Unit,
) {
    val c = ChildThemeColors.current
    val small = LocalDensity.current.fontScale > 1.2f
    val controls: @Composable RowScope.() -> Unit = {
        val label = stringResource(if (ui.colors) R.string.coran_colors_on else R.string.coran_colors_off)
        TextButton(
            onClick = legend, modifier = Modifier.heightIn(min = 48.dp).border(1.dp, c.border, edge).testTag("coran-tajwid"),
            contentPadding = PaddingValues(horizontal = 10.dp),
        ) {
            if (ui.colors && !small) {
                for (rule in listOf(Tajwid.MADD_2, Tajwid.GHUNNA, Tajwid.IKHFA, Tajwid.QALQALA)) {
                    Canvas(Modifier.size(10.dp)) { drawCircle(Color(rule.ink(c.dark).toInt()), 3.5.dp.toPx()) }
                }
                Spacer(Modifier.width(5.dp))
            }
            Text(if (small) stringResource(R.string.coran_tajwid) else label, style = MaterialTheme.typography.labelMedium)
        }
        if (!wide) Spacer(Modifier.weight(1f))
        zoom(this)
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = actions::close, modifier = Modifier.heightIn(min = 48.dp).border(1.dp, c.border, edge)
                .testTag("coran-retour"), contentPadding = PaddingValues(horizontal = 8.dp)) {
                Text(stringResource(R.string.coran_back), style = MaterialTheme.typography.labelMedium)
            }
            Row(Modifier.background(c.neutralBg, edge).border(1.dp, c.border, edge).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.background(MaterialTheme.colorScheme.surface, edge).padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(ChildIcons.Book, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(stringResource(if (wide) R.string.coran_mode_book else R.string.coran_book_short),
                        style = MaterialTheme.typography.labelMedium)
                }
                val mode = stringResource(R.string.coran_mode_switch_scroll)
                TextButton(onClick = { actions.bookMode(false) }, contentPadding = PaddingValues(horizontal = 6.dp),
                    modifier = Modifier.heightIn(min = 48.dp).testTag("coran-mode-livre-lecteur").semantics { contentDescription = mode }) {
                    Text(stringResource(R.string.coran_mode_scroll), style = MaterialTheme.typography.labelMedium)
                }
            }
            if (wide) controls(this)
            ExpandButton(wide, expand)
        }
        if (!wide) Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, content = controls)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BookColorKey() {
    val dark = ChildThemeColors.current.dark
    val labels = listOf(
        Tajwid.MADD_2 to R.string.coran_key_two, Tajwid.MADD_45 to R.string.coran_key_four,
        Tajwid.MADD_6 to R.string.coran_key_six, Tajwid.STOP to R.string.coran_key_stop,
        Tajwid.GHUNNA to R.string.coran_key_ghunna, Tajwid.IDGHAM to R.string.coran_key_idgham,
        Tajwid.IKHFA to R.string.coran_key_ikhfa, Tajwid.IQLAB to R.string.coran_key_iqlab,
        Tajwid.QALQALA to R.string.coran_key_qalqala, Tajwid.SILENT to R.string.coran_key_silent,
    )
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        for ((rule, label) in labels) {
            val color = Color(rule.ink(dark).toInt())
            Row(verticalAlignment = Alignment.CenterVertically) {
                Canvas(Modifier.size(9.dp)) { drawCircle(color) }
                Spacer(Modifier.width(4.dp))
                Text(stringResource(label), style = MaterialTheme.typography.bodySmall, color = color)
            }
        }
    }
}
