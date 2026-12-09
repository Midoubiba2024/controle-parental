package fr.controleparental.child.ui

import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.data.ReportPrefs
import java.util.Date
import kotlinx.coroutines.delay

/**
 * LOT 17 — Transparence (invariant b) : l'enfant voit À QUELLE FRÉQUENCE ses
 * parents reçoivent un relevé (temps d'écran, applications, état de l'appareil),
 * et l'heure du DERNIER ENVOI. Le SOS, lui, part tout de suite.
 *
 * Composable autonome, appelé par UNE ligne depuis l'écran « Mes données » (le
 * LOT 16 le replacera dans l'onglet « Partagé »).
 */
@Composable
fun ReportCadenceInfo(deviceId: String) {
    val context = LocalContext.current
    val prefs = remember { ReportPrefs(context) }
    val written by ReportPrefs.updates.collectAsState()
    // Relu à chaque écriture du service (même processus) et chaque minute (« il y a … »).
    var minuteTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) { delay(60_000L); minuteTick++ }
    }
    val snap = remember(written, minuteTick, deviceId) { prefs.snapshot(deviceId) }

    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(stringResource(R.string.report_cadence_title), style = MaterialTheme.typography.titleSmall)
            Spacer(Modifier.height(6.dp))
            val minutes = snap.intervalMin
            val res = context.resources
            Text(
                when {
                    minutes == 1 -> stringResource(R.string.report_cadence_every_minute)
                    minutes == 60 -> stringResource(R.string.report_cadence_every_hour)
                    minutes % 60 == 0 -> res.getQuantityString(R.plurals.report_cadence_every_hours, minutes / 60, minutes / 60)
                    else -> res.getQuantityString(R.plurals.report_cadence_every_minutes, minutes, minutes)
                },
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(4.dp))
            val last = snap.lastSentAtMs
            Text(
                if (last == null) {
                    stringResource(R.string.report_cadence_never)
                } else {
                    val time = DateFormat.getTimeFormat(context).format(Date(last))
                    if (DateUtils.isToday(last)) stringResource(R.string.report_cadence_last_today, time)
                    else stringResource(R.string.report_cadence_last_day, DateFormat.getDateFormat(context).format(Date(last)), time)
                },
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(4.dp))
            Text(stringResource(R.string.report_cadence_exceptions), style = MaterialTheme.typography.bodySmall)
            Text(stringResource(R.string.report_cadence_sleep), style = MaterialTheme.typography.bodySmall)
        }
    }
    Spacer(Modifier.height(12.dp))
}
