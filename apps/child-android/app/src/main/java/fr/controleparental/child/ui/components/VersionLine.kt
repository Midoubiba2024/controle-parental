package fr.controleparental.child.ui.components

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import fr.controleparental.child.R
import fr.controleparental.child.ui.model.BuildStamp
import fr.controleparental.child.ui.theme.ChildThemeColors
import java.time.ZoneId

/**
 * LOT 36 — « Appli enfant v345 », en haut à gauche de chaque page (« v345 » si la place
 * manque : petit écran, texte très agrandi). Toujours UNE seule ligne, qui ne déplace ni le SOS
 * ni l'appel d'urgence (112) : sa place est choisie par ChildApp et par les deux accueils.
 *
 * C'est le numéro de l'appli de l'ENFANT, celui de son APK ; la console a son propre compteur.
 */
@Composable
fun ShortVersionLine(versionCode: Int, modifier: Modifier = Modifier, color: Color = ChildThemeColors.current.inkSecondary) {
    if (versionCode <= 0) return
    val style = MaterialTheme.typography.bodySmall
    val named = stringResource(R.string.app_version_named, versionCode)
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val fits = measurer.measure(named, style, maxLines = 1).size.width <= constraints.maxWidth
        Text(
            if (fits) named else stringResource(R.string.app_version_short, versionCode),
            style = style,
            color = color,
            maxLines = 1,
            modifier = Modifier.testTag("version-appli"),
        )
    }
}

/**
 * LOT 24 — « Version 301 · éditée le 10/12/2026 à 23:40 » (ou « Version 301 » pour une
 * version de développement) : en bas de Réglages et sur l'écran d'appairage. Même numéro
 * que [ShortVersionLine].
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
        modifier = modifier.testTag("version-appli-detail"),
    )
}
