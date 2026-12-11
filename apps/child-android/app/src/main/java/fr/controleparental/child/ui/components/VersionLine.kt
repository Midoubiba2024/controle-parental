package fr.controleparental.child.ui.components

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import fr.controleparental.child.R
import fr.controleparental.child.ui.model.BuildStamp
import fr.controleparental.child.ui.theme.ChildThemeColors
import java.time.ZoneId

/**
 * LOT 24 — « Version 301 · éditée le 10/12/2026 à 23:40 » (ou « Version 301 » pour une
 * version de développement) : en haut de l'accueil, en bas de Réglages, sur l'écran
 * d'appairage. Même numéro que l'APK publié et que la console.
 */
@Composable
fun VersionLine(versionCode: Int, buildTime: String?, modifier: Modifier = Modifier, textAlign: TextAlign? = null) {
    if (versionCode <= 0) return
    val stamp = BuildStamp.of(buildTime, ZoneId.systemDefault())
    Text(
        if (stamp != null) stringResource(R.string.app_version_dated, versionCode, stamp.date, stamp.time)
        else stringResource(R.string.app_version_number, versionCode),
        style = MaterialTheme.typography.bodySmall,
        color = ChildThemeColors.current.inkSecondary,
        textAlign = textAlign,
        modifier = modifier.testTag("version-appli"),
    )
}
