package fr.controleparental.child.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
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
 * gros bouton SOS, l'appel d'urgence (112) JUSTE dessous — jamais masqué, quel que soit
 * l'état du réseau —, puis l'état VRAI de l'alerte (LOT 14) et les conseils d'appel.
 */
@Composable
fun SosSection(sos: SosUi, actions: ChildActions, young: Boolean, modifier: Modifier = Modifier) {
    val c = ChildThemeColors.current
    val sosTitle = stringResource(R.string.sos_title)
    ChildCard(modifier = modifier.semantics { contentDescription = sosTitle }, radius = if (young) 28.dp else 22.dp) {
        Button(
            onClick = { actions.sos() },
            enabled = !sos.busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = if (young) 150.dp else 76.dp).testTag("sos-bouton"),
            shape = RoundedCornerShape(if (young) 28.dp else 18.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = c.sos, contentColor = c.onSos,
                disabledContainerColor = c.sos.copy(alpha = 0.75f), disabledContentColor = c.onSos,
            ),
        ) {
            // Texte du téléphone très agrandi : le mot « SOS » garde toute la largeur (jamais coupé).
            if (LocalDensity.current.fontScale < LARGE_FONT_SCALE) {
                Icon(ChildIcons.Sos, contentDescription = null, modifier = Modifier.size(if (young) 56.dp else 34.dp))
                Spacer(Modifier.width(14.dp))
            }
            Column {
                Text(
                    stringResource(R.string.sos_button_big),
                    modifier = Modifier.testTag(TAG_SOS_TEXT),
                    style = MaterialTheme.typography.displaySmall.copy(
                        fontSize = if (young) 40.sp else 28.sp, lineHeight = if (young) 44.sp else 30.sp,
                    ),
                )
                val style = MaterialTheme.typography.labelLarge.copy(fontSize = if (young) 20.sp else 16.sp)
                SteadyContent(
                    sos.busy, Alignment.TopStart,
                    idle = { Text(stringResource(R.string.sos_button), style = style) },
                    sending = { Text(stringResource(R.string.sos_sending), style = style) },
                )
            }
        }
        EmergencyButton(actions, Modifier.fillMaxWidth())
        SosStatus(sos, actions)
        // LOT 20 — message, photos, « Appeler papa / maman » : APRÈS le SOS et le 112,
        // jamais au-dessus d'eux (carte dans son propre fichier, location/SosExtrasCard.kt).
        SosExtrasCard(sosId = sos.extrasSosId, serverKnows = sos.extrasServerKnows)
    }
}

/** Bouton d'appel d'urgence (112) : bordure rouge, texte rouge foncé (contraste AA). */
@Composable
fun EmergencyButton(actions: ChildActions, modifier: Modifier = Modifier, compact: Boolean = false) {
    val c = ChildThemeColors.current
    OutlinedButton(
        onClick = { actions.dial(Config.EMERGENCY_NUMBER) },
        modifier = modifier.heightIn(min = if (compact) 52.dp else 48.dp).testTag("urgence-bouton"),
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(2.dp, c.sos),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = MaterialTheme.colorScheme.surface, contentColor = c.sosText),
    ) {
        Icon(ChildIcons.Phone, contentDescription = null, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Text(
            stringResource(R.string.sos_call_emergency, Config.EMERGENCY_NUMBER),
            modifier = Modifier.testTag(TAG_EMERGENCY_TEXT),
            style = MaterialTheme.typography.labelMedium.copy(fontSize = 17.sp),
            textAlign = TextAlign.Center,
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
 * Barre SOS + 112 épinglée en haut des onglets (et de l'accueil quand sa carte SOS est
 * sortie de l'écran) : le SOS et l'appel d'urgence restent à UN appui, jamais masqués
 * ni recouverts. Après un SOS lancé d'ici, l'accueil s'affiche avec l'état de l'alerte.
 */
@Composable
fun SosBar(busy: Boolean, actions: ChildActions, modifier: Modifier = Modifier) {
    val c = ChildThemeColors.current
    Row(
        modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.background)
            .readableWidth()
            .padding(horizontal = ScreenPadding, vertical = 8.dp)
            .testTag("barre-sos"),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val sosLabel = stringResource(R.string.sos_bar_description)
        val sendingState = stringResource(R.string.sos_bar_sending)
        // « SOS » garde la largeur de son mot (jamais coupé ni rogné) ; l'appel d'urgence
        // prend le reste et passe à la ligne si le texte du téléphone est très grand.
        Button(
            onClick = { actions.sos() },
            enabled = !busy,
            modifier = Modifier
                .widthIn(min = 96.dp)
                .heightIn(min = 52.dp)
                .semantics {
                    contentDescription = sosLabel
                    if (busy) stateDescription = sendingState
                }
                .testTag("barre-sos-bouton"),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = c.sos, contentColor = c.onSos,
                disabledContainerColor = c.sos.copy(alpha = 0.75f), disabledContentColor = c.onSos,
            ),
            // Marges du bouton posées autour de « SOS » : « Envoi… », plus long, peut s'y étendre.
            contentPadding = PaddingValues(),
        ) {
            SteadyContent(
                busy, Alignment.Center,
                idle = {
                    SosBarLabel(R.string.sos_button_big, MaterialTheme.typography.titleMedium, shown = !busy, modifier = Modifier.padding(ButtonDefaults.ContentPadding))
                },
                sending = { SosBarLabel(R.string.sos_sending, MaterialTheme.typography.labelLarge, shown = true) },
            )
        }
        EmergencyButton(actions, Modifier.weight(1f), compact = true)
    }
}

/** Pictogramme et mot du bouton SOS de la barre ; [shown] : faux quand ils ne font que garder leur place. */
@Composable
private fun SosBarLabel(text: Int, style: TextStyle, shown: Boolean, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        // Grand texte (taille du téléphone augmentée) : le mot reste entier, sans pictogramme.
        if (LocalDensity.current.fontScale < LARGE_FONT_SCALE) {
            Icon(ChildIcons.Sos, contentDescription = null, modifier = Modifier.size(24.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(stringResource(text), modifier = if (shown) Modifier.testTag(TAG_SOS_TEXT) else Modifier, style = style)
    }
}

/**
 * LOT 36 — Contenu d'un bouton SOS : [idle], ou [sending] pendant l'envoi, écrit au même endroit.
 * [idle] garde alors sa place, invisible et muet pour un lecteur d'écran : le bouton ne change pas
 * de taille, et l'appel d'urgence (112), à côté ou dessous, ne bouge pas et reste lisible.
 */
@Composable
private fun SteadyContent(busy: Boolean, alignment: Alignment, idle: @Composable () -> Unit, sending: @Composable () -> Unit) {
    Box {
        Box(if (busy) Modifier.alpha(0f).clearAndSetSemantics {} else Modifier) { idle() }
        if (busy) Box(Modifier.matchParentSize(), contentAlignment = alignment) { sending() }
    }
}

/** Repères de test (et d'UI Automator) des textes « SOS » et « Appel d'urgence 112 ». */
const val TAG_SOS_TEXT = "texte-sos"
const val TAG_EMERGENCY_TEXT = "texte-urgence"

/** Au-delà de cette taille de texte du téléphone, les pictogrammes cèdent la place au mot « SOS ». */
private const val LARGE_FONT_SCALE = 1.3f
