package fr.controleparental.child.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.location.SosCard
import fr.controleparental.child.location.SosExtrasCard
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.model.SosUi
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/**
 * LOT 16 — Bloc SOS de l'accueil (préado / ado, ou [young] pour le jeune enfant) : le
 * gros bouton SOS, l'appel d'urgence (112) à côté ou juste dessous — jamais masqué, quel que soit
 * l'état du réseau —, puis l'état VRAI de l'alerte (LOT 14) et les conseils d'appel.
 */
@Composable
fun SosSection(sos: SosUi, actions: ChildActions, young: Boolean, modifier: Modifier = Modifier) {
    val c = ChildThemeColors.current
    val sosTitle = stringResource(R.string.sos_title)
    val minimum = if (young) 88.dp else 76.dp
    val titleStyle = MaterialTheme.typography.displaySmall.copy(
        fontSize = if (young) 40.sp else 28.sp, lineHeight = if (young) 44.sp else 30.sp,
    )
    val sosButton: @Composable (Modifier) -> Unit = { place ->
        Button(
            onClick = { actions.sos() },
            enabled = !sos.busy,
            modifier = place.heightIn(min = minimum).testTag("sos-bouton"),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
            shape = RoundedCornerShape(if (young) 28.dp else 18.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = c.sos, contentColor = c.onSos,
                disabledContainerColor = c.sos, disabledContentColor = c.onSos,
            ),
        ) {
            // Texte du téléphone très agrandi : le mot « SOS » garde toute la largeur (jamais coupé).
            if (LocalDensity.current.fontScale <= 1f) {
                Icon(ChildIcons.Sos, contentDescription = null, modifier = Modifier.size(if (young) 32.dp else 26.dp))
                Spacer(Modifier.width(6.dp))
            }
            Column {
                Text(
                    stringResource(R.string.sos_button_big),
                    modifier = Modifier.testTag(TAG_SOS_TEXT),
                    style = titleStyle,
                )
                val style = MaterialTheme.typography.labelLarge.copy(fontSize = if (young) 17.sp else 16.sp)
                SteadyContent(
                    sos.busy, Alignment.TopStart,
                    idle = { Text(stringResource(R.string.sos_button), style = style) },
                    sending = { Text(stringResource(R.string.sos_sending), style = style) },
                )
            }
        }
    }
    ChildCard(modifier = modifier.semantics { contentDescription = sosTitle }, padding = 8.dp) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // En paysage bas, empiler les urgences les ferait sortir de l'écran à 200 %.
            // Sur tablette, chaque bouton reste centré dans la colonne de lecture.
            if (lowScreen() || (maxWidth in 300.dp..540.dp && LocalDensity.current.fontScale <= 1f)) {
                Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    sosButton(Modifier.weight(0.56f).fillMaxHeight())
                    EmergencyButton(actions, Modifier.weight(0.44f).fillMaxHeight().heightIn(min = minimum), titleStyle)
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    sosButton(Modifier.fillMaxWidth())
                    EmergencyButton(actions, Modifier.fillMaxWidth().heightIn(min = minimum))
                }
            }
        }
        SosStatus(sos, actions)
        // LOT 20 — message, photos, « Appeler papa / maman » : APRÈS le SOS et le 112,
        // jamais au-dessus d'eux (carte dans son propre fichier, location/SosExtrasCard.kt).
        SosExtrasCard(sosId = sos.extrasSosId, serverKnows = sos.extrasServerKnows)
    }
}

/** Bouton d'appel d'urgence (112) : bordure rouge, texte rouge foncé (contraste AA). */
@Composable
private fun EmergencyButton(
    actions: ChildActions,
    modifier: Modifier,
    numberStyle: androidx.compose.ui.text.TextStyle? = null,
) {
    val c = ChildThemeColors.current
    OutlinedButton(
        onClick = { actions.dial(Config.EMERGENCY_NUMBER) },
        modifier = modifier.testTag("urgence-bouton"),
        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp),
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(2.dp, c.sos),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = MaterialTheme.colorScheme.surface, contentColor = c.sosText),
    ) {
        Icon(ChildIcons.Phone, contentDescription = null, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(if (numberStyle == null) 8.dp else 4.dp))
        val label = stringResource(R.string.sos_call_emergency, Config.EMERGENCY_NUMBER)
        Text(
            buildAnnotatedString {
                append(label)
                // Un seul libellé, sans retour à la ligne dans le texte lu par TalkBack.
                val start = label.indexOf(Config.EMERGENCY_NUMBER)
                if (numberStyle != null && start >= 0) {
                    val end = start + Config.EMERGENCY_NUMBER.length
                    addStyle(ParagraphStyle(lineHeight = numberStyle.lineHeight), start, end)
                    addStyle(SpanStyle(fontSize = numberStyle.fontSize, fontWeight = numberStyle.fontWeight), start, end)
                }
            },
            modifier = Modifier.testTag(TAG_EMERGENCY_TEXT),
            style = MaterialTheme.typography.labelMedium.copy(fontSize = if (numberStyle == null) 17.sp else 16.sp),
            textAlign = if (numberStyle == null) TextAlign.Center else TextAlign.Start,
        )
    }
}

/** État de l'alerte, conseils et appareils sans téléphonie (textes du LOT 14, inchangés). */
@Composable
private fun SosStatus(sos: SosUi, actions: ChildActions) {
    val live = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
    if (sos.alreadySent) {
        // LOT 24 — appui répété : aucun deuxième SOS, et l'enfant le lit (lecteur d'écran compris).
        Text(
            stringResource(sos.alreadySentText),
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
            modifier = live.testTag("sos-deja-lance"),
        )
    }
    if (sos.failed) {
        Text(
            stringResource(R.string.sos_failed, Config.EMERGENCY_NUMBER),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.error,
            modifier = live,
        )
    } else if (sos.stage != null) {
        Text(stringResource(sos.stage), style = MaterialTheme.typography.bodyMedium, modifier = live)
        if (sos.advice != null) {
            Text(
                stringResource(sos.advice, Config.EMERGENCY_NUMBER),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
    if (sos.showCallSomeone) {
        OutlinedButton(
            onClick = { actions.dial(null) },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            shape = RoundedCornerShape(14.dp),
        ) {
            Icon(ChildIcons.Phone, contentDescription = null, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.sos_call_someone), style = MaterialTheme.typography.labelMedium)
        }
    }
    when (sos.noPhone) {
        SosCard.NoPhone.CANNOT -> Text(
            stringResource(R.string.sos_no_phone, Config.EMERGENCY_NUMBER),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.error,
        )
        SosCard.NoPhone.MAYBE -> Text(
            stringResource(R.string.sos_no_phone_device, Config.EMERGENCY_NUMBER),
            style = MaterialTheme.typography.bodyMedium,
        )
        SosCard.NoPhone.NONE -> Unit
    }
}

/**
 * LOT 36 — Contenu d'un bouton SOS : [idle], ou [sending] pendant l'envoi, écrit au même endroit.
 * [idle] garde alors sa place, invisible et muet pour un lecteur d'écran : le bouton ne change pas
 * de taille, et l'appel d'urgence (112), dessous, ne bouge pas et reste lisible.
 */
@Composable
private fun SteadyContent(busy: Boolean, alignment: Alignment, idle: @Composable () -> Unit, sending: @Composable () -> Unit) {
    Box {
        Box(if (busy) Modifier.alpha(0f).clearAndSetSemantics {} else Modifier) { idle() }
        if (busy) Box(Modifier.matchParentSize(), contentAlignment = alignment) { sending() }
    }
}

/**
 * Écran bas (téléphone couché) ou texte très agrandi : le bloc SOS passe AVANT le bonjour, pour
 * être entier dès l'ouverture de l'accueil, sans défiler.
 */
@Composable
fun sosBeforeGreeting(): Boolean = lowScreen() || LocalDensity.current.fontScale >= LARGE_FONT_SCALE

@Composable
private fun lowScreen(): Boolean = LocalConfiguration.current.screenHeightDp < 480

/** Repères de test (et d'UI Automator) des textes « SOS » et « Appel d'urgence 112 ». */
const val TAG_SOS_TEXT = "texte-sos"
const val TAG_EMERGENCY_TEXT = "texte-urgence"

/** Au-delà de cette taille de texte du téléphone, les pictogrammes cèdent la place au mot « SOS ». */
private const val LARGE_FONT_SCALE = 1.3f
