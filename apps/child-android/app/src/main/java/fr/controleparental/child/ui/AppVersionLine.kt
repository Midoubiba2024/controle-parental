package fr.controleparental.child.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import fr.controleparental.child.BuildConfig
import fr.controleparental.child.R
import fr.controleparental.child.update.AppUpdater
import java.text.DateFormat
import java.util.Date

/**
 * LOT 18 — Ligne de version (transparence : l'enfant voit quelle version tourne et
 * quand elle s'est mise à jour toute seule). Composable SÉPARÉ et minimal : la mise
 * en page de « Mes données » appartient au LOT 16, qui la placera où il veut.
 */
@Composable
fun AppVersionLine(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val updatedAt = remember { AppUpdater.lastUpdatedAt(context) }
    val text = if (updatedAt != null) {
        val day = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(updatedAt))
        stringResource(R.string.app_version_updated_line, BuildConfig.VERSION_NAME, day)
    } else {
        stringResource(R.string.app_version_line, BuildConfig.VERSION_NAME)
    }
    Text(text, modifier = modifier, style = MaterialTheme.typography.bodySmall)
}
