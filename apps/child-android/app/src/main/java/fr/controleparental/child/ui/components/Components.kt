package fr.controleparental.child.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import android.content.res.Configuration
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.graphics.drawable.toBitmap
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.ui.model.PillStyle
import fr.controleparental.child.ui.theme.ChildThemeColors

/** Marges de la charte : 20 dp sur les côtés, 14 dp entre les blocs. */
val ScreenPadding = 20.dp
val BlockGap = 14.dp

/** Largeur du contenu : toute celle d'un téléphone, jamais plus de 640 dp sur une tablette. */
val ContentMaxWidth = 640.dp

/**
 * Tablette ou écran large : le contenu reste CENTRÉ, dans une largeur confortable à lire et à
 * toucher. Sur téléphone, rien ne change. À poser après le défilement (toute la largeur de
 * l'écran reste sensible au doigt) et avant les marges.
 */
fun Modifier.readableWidth(): Modifier =
    fillMaxWidth().wrapContentWidth(Alignment.CenterHorizontally).widthIn(max = ContentMaxWidth).fillMaxWidth()

/** Carte de la charte : fond carte, bordure fine, coins arrondis selon l’âge, léger relief. */
@Composable
fun ChildCard(
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.surface,
    borderColor: Color? = ChildThemeColors.current.border,
    contentColor: Color = MaterialTheme.colorScheme.onSurface,
    radius: Dp? = null,
    padding: Dp = 16.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = radius?.let { RoundedCornerShape(it) } ?: MaterialTheme.shapes.large,
        color = color,
        contentColor = contentColor,
        shadowElevation = if (borderColor != null) 1.dp else 0.dp,
        border = borderColor?.let { BorderStroke(1.dp, it) },
    ) {
        Column(Modifier.padding(padding), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

/** Pastille d'icône douce (36 dp, coins arrondis 11 dp) pour structurer chaque carte et ligne. */
@Composable
fun IconBadge(
    icon: ImageVector,
    bg: Color = ChildThemeColors.current.brandSoft,
    tint: Color = ChildThemeColors.current.brandDark,
    size: Dp = 36.dp,
    iconSize: Dp = 20.dp,
) {
    Box(
        Modifier.size(size).clip(MaterialTheme.shapes.small).background(bg),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(iconSize))
    }
}

/** Séparateur discret entre deux lignes d'une même carte. */
@Composable
fun SectionDivider() {
    HorizontalDivider(color = ChildThemeColors.current.border.copy(alpha = 0.7f))
}

/** Titre d'écran (28 sp) et sous-titre éventuel. */
@Composable
fun ScreenHeader(title: String, subtitle: String? = null, small: Boolean = false) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            title,
            style = if (small) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.headlineMedium,
            modifier = Modifier.semantics { heading() },
        )
        if (subtitle != null) {
            Text(
                subtitle,
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                color = ChildThemeColors.current.inkSecondary,
            )
        }
    }
}

/** Titre de carte (20 sp) précédé de son pictogramme (en badge doux lorsqu'une icône est fournie). */
@Composable
fun CardTitle(
    text: String,
    icon: ImageVector? = null,
    color: Color = MaterialTheme.colorScheme.onSurface,
    iconBg: Color = ChildThemeColors.current.brandSoft,
    iconTint: Color = ChildThemeColors.current.brandDark,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            IconBadge(icon, bg = iconBg, tint = iconTint)
            Spacer(Modifier.width(10.dp))
        }
        Text(text, style = MaterialTheme.typography.titleMedium, color = color, modifier = Modifier.semantics { heading() })
    }
}

/** Ligne « libellé … valeur » d'une carte (17 sp). */
@Composable
fun LabelValueRow(label: String, value: String, detail: String? = null, valueBold: Boolean = true) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyMedium, color = ChildThemeColors.current.inkSecondary)
            if (detail != null) {
                Text(detail, style = MaterialTheme.typography.bodySmall, color = ChildThemeColors.current.inkSecondary)
            }
        }
        Spacer(Modifier.width(12.dp))
        Text(
            value,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (valueBold) FontWeight.ExtraBold else FontWeight.Normal),
        )
    }
}

/** Pastille arrondie (état, limite, « Toujours permis »…). */
@Composable
fun Pill(text: String, style: PillStyle, modifier: Modifier = Modifier) {
    val c = ChildThemeColors.current
    val (bg, fg) = when (style) {
        PillStyle.TEAL -> c.tealSoft to c.tealInk
        PillStyle.WARNING -> c.warningBg to c.warningInk
        PillStyle.SUCCESS -> c.successSoft to c.successInk
    }
    Box(
        modifier
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .padding(horizontal = 12.dp, vertical = 4.dp),
    ) {
        Text(text, style = MaterialTheme.typography.labelMedium.copy(fontSize = MaterialTheme.typography.bodySmall.fontSize), color = fg)
    }
}

/** Pastille neutre (liste « Jamais »). */
@Composable
fun NeutralChip(text: String) {
    val c = ChildThemeColors.current
    Box(
        Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(c.neutralBg)
            .padding(horizontal = 14.dp, vertical = 6.dp),
    ) {
        Text(text, style = MaterialTheme.typography.labelMedium.copy(fontSize = MaterialTheme.typography.bodySmall.fontSize), color = c.neutralInk)
    }
}

/** Le nom latin sous la calligraphie est aussi son unique libellé pour TalkBack. */
@Composable
fun AppLogo(size: Dp, modifier: Modifier = Modifier, lightLetters: Boolean = ChildThemeColors.current.dark) {
    // Le ciel du soir demande la variante nuit même si le téléphone reste en mode clair.
    val context = LocalContext.current
    val resources = remember(context, lightLetters) {
        context.createConfigurationContext(Configuration().apply {
            uiMode = if (lightLetters) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
        }).resources
    }
    val pixels = with(LocalDensity.current) { (size * 1.92f).roundToPx() }
    val logo = remember(resources, pixels) {
        resources.getDrawable(R.drawable.ic_launcher_foreground, null).toBitmap(pixels, pixels).asImageBitmap()
    }
    val labelSize = with(LocalDensity.current) { (size / 4).coerceIn(12.dp, 20.dp).toSp() }
    Column(
        modifier = modifier
            .padding(horizontal = 4.dp, vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // La marge de sécurité de l'icône adaptative est inutile dans l'application.
        Box(Modifier.size(size), contentAlignment = Alignment.Center) {
            Image(
                bitmap = logo,
                contentDescription = null,
                modifier = Modifier.requiredSize(size * 1.92f),
            )
        }
        Text(
            stringResource(R.string.amana_name), color = Color(resources.getColor(R.color.amana_encre, null)),
            style = MaterialTheme.typography.labelMedium.copy(fontSize = labelSize, lineHeight = labelSize * 1.25f),
        )
    }
}

/** Bouton plein de la charte (≥ 56 dp, texte 18 sp). */
@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    container: Color = MaterialTheme.colorScheme.primary,
    content: Color = MaterialTheme.colorScheme.onPrimary,
    enabled: Boolean = true,
    minHeight: Dp = if (ChildThemeColors.current.young) 64.dp else 56.dp,
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.fillMaxWidth().heightIn(min = minHeight),
        shape = MaterialTheme.shapes.medium,
        colors = ButtonDefaults.buttonColors(containerColor = container, contentColor = content),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(22.dp))
            Spacer(Modifier.width(10.dp))
        }
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

/** Petit bouton d'action d'une carte (≥ 48 dp). */
@Composable
fun CardButton(text: String, onClick: () -> Unit, enabled: Boolean = true, modifier: Modifier = Modifier) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = if (ChildThemeColors.current.young) 56.dp else 48.dp),
        shape = MaterialTheme.shapes.medium,
    ) { Text(text, style = MaterialTheme.typography.labelMedium) }
}

/** Espace vertical de la charte. */
@Composable
fun Gap(height: Dp = BlockGap) = Spacer(Modifier.height(height))
