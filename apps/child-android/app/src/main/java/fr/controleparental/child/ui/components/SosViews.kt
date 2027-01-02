package fr.controleparental.child.ui.components

import android.content.res.Configuration
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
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

/** Barre réservée par l'accueil, hors de la colonne défilante et au-dessus des onglets. */
@Composable
fun SosSection(
    sos: SosUi,
    actions: ChildActions,
    young: Boolean,
    modifier: Modifier = Modifier,
    onReturnToTop: () -> Unit = {},
) {
    val c = ChildThemeColors.current
    val title = stringResource(R.string.sos_title)
    val sosWord = stringResource(R.string.sos_button_big)
    val sending = stringResource(R.string.sos_sending)
    val alert = stringResource(R.string.sos_button)
    val call = stringResource(R.string.sos_call_emergency, Config.EMERGENCY_NUMBER)
    val explanation = call.removeSuffix(Config.EMERGENCY_NUMBER).trimEnd()
    val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    val stacked = !landscape && LocalDensity.current.fontScale > 1f
    val measure = rememberTextMeasurer()
    val heading = MaterialTheme.typography.displaySmall
    val caption = MaterialTheme.typography.labelSmall
    BoxWithConstraints(
        modifier.fillMaxWidth().testTag("barre-secours").semantics { contentDescription = title }.background(MaterialTheme.colorScheme.surface)
            .readableWidth().padding(top = 8.dp, bottom = 12.dp),
    ) {
        // Mesure en pixels avec la police et le zoom réels, y compris « Envoi… ».
        // On réserve le même espace dans les deux états. Aucune ellipse ni coupe de mot.
        val density = LocalDensity.current
        val edge = if (maxWidth <= 340.dp) 4.dp else 10.dp
        val room = constraints.maxWidth - with(density) { 8.dp.roundToPx() + 2 * edge.roundToPx() }
        val gap = with(density) { 5.dp.roundToPx() }
        val sosPadding = with(density) { 2 * 8.dp.roundToPx() }
        // Les 2 dp de bordure laissent encore 8 dp libres de chaque côté.
        val callPadding = with(density) { 2 * 10.dp.roundToPx() }
        fun width(text: String, style: TextStyle) = measure.measure(text, style, softWrap = false).size.width
        val titleSize = if (young) 27f else 25f
        val detailSize = if (landscape) 16f else 14f
        fun style(base: TextStyle, size: Float) = base.copy(fontSize = size.sp, lineHeight = (size * 1.18f).sp)
        fun needed(title: String, detail: String, padding: Int, big: TextStyle, small: TextStyle): Int {
            val word = width(title, big)
            val text = when {
                landscape -> width(detail, small)
                stacked -> detail.split(' ').maxOf { width(it, small) }
                else -> twoLineWidth(detail) { width(it, small) }
            }
            return padding + 2 + if (stacked) maxOf(word, text) else word + gap + text
        }
        var factor = 1f
        var big = style(heading, titleSize)
        var small = style(caption, detailSize)
        var left = needed(sosWord, alert, sosPadding, big, small)
        var right = needed(Config.EMERGENCY_NUMBER, explanation, callPadding, big, small)
        // En paysage, la phrase entière doit tenir sur une seule ligne même au zoom maximal.
        while ((left + right > room || right >= room / 2) && factor > 0.3f) {
            factor -= 0.025f
            big = style(heading, titleSize * factor)
            small = style(caption, detailSize * factor)
            left = needed(sosWord, alert, sosPadding, big, small)
            right = needed(Config.EMERGENCY_NUMBER, explanation, callPadding, big, small)
        }
        val preferred = if (stacked) twoLineWidth(alert) { width(it, small) } + sosPadding + 2 else left
        val sosWidth = maxOf(room / 2 + 1, left, minOf(maxOf(preferred, (room * 0.54f).toInt()), room - right))
        // Seule l'explication change. Mesurer les deux textes sans exposer de doublon à TalkBack.
        val available = sosWidth - sosPadding - (if (stacked) 0 else width(sosWord, big) + gap)
        val limits = Constraints(maxWidth = available.coerceAtLeast(1))
        val idle = measure.measure(alert, small, constraints = limits).size
        val busy = measure.measure(sending, small, constraints = limits).size
        // En paysage, le groupe entier tient sur une ligne et se centre sur sa largeur réelle.
        val detailWidth = if (landscape && sos.busy) busy.width else maxOf(idle.width, busy.width)
        val space = with(density) { detailWidth.toDp() }
        val height = with(density) { maxOf(idle.height, busy.height).toDp() }
        val shape = RoundedCornerShape(if (young) 20.dp else 15.dp)
        Row(Modifier.fillMaxWidth().padding(horizontal = edge).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = { actions.sos(); onReturnToTop() },
                enabled = !sos.busy,
                modifier = Modifier.width(with(density) { sosWidth.toDp() }).heightIn(min = 60.dp).fillMaxHeight().testTag("sos-bouton"),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp), shape = shape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = c.sos, contentColor = c.onSos,
                    disabledContainerColor = c.sos, disabledContentColor = c.onSos,
                ),
            ) {
                val detail = if (sos.busy) sending else alert
                // Un seul texte : d'une liste, Android ne transmet que le premier. Un lecteur d'écran
                // lirait « SOS » sans dire à qui l'alerte part, ni que l'envoi est en cours.
                val spoken = stringResource(R.string.sos_button_spoken, sosWord, detail)
                RescueLabel(stacked, Modifier.clearAndSetSemantics { text = AnnotatedString(spoken) },
                    title = { Text(sosWord, Modifier.testTag(TAG_SOS_TEXT), style = big) },
                    detail = {
                        Box(Modifier.width(space).heightIn(min = height),
                            contentAlignment = if (stacked) Alignment.Center else Alignment.CenterStart) {
                            Text(detail, Modifier.testTag("explication-sos"), style = small,
                                textAlign = if (stacked) TextAlign.Center else TextAlign.Start)
                        }
                    },
                )
            }
            OutlinedButton(
                onClick = { actions.dial(Config.EMERGENCY_NUMBER) },
                modifier = Modifier.weight(1f).heightIn(min = 60.dp).fillMaxHeight().testTag("urgence-bouton"),
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp), shape = shape, border = BorderStroke(2.dp, c.sos),
                colors = ButtonDefaults.outlinedButtonColors(containerColor = MaterialTheme.colorScheme.surface, contentColor = c.sosText),
            ) {
                // Le numéro vient en premier à l'écran. TalkBack garde la phrase entière dans l'ordre habituel.
                RescueLabel(stacked, Modifier.clearAndSetSemantics { text = AnnotatedString(call) },
                    title = { Text(Config.EMERGENCY_NUMBER, Modifier.testTag(TAG_EMERGENCY_TEXT), style = big) },
                    detail = { Text(explanation, Modifier.testTag("explication-urgence"), style = small, textAlign = if (stacked) TextAlign.Center else TextAlign.Start) },
                )
            }
        }
    }
}

private fun twoLineWidth(label: String, width: (String) -> Int): Int =
    label.indices.filter { label[it] == ' ' }.minOfOrNull {
        maxOf(width(label.substring(0, it)), width(label.substring(it + 1)))
    } ?: width(label)

@Composable
private fun RescueLabel(stacked: Boolean, modifier: Modifier, title: @Composable () -> Unit, detail: @Composable () -> Unit) {
    if (stacked) {
        Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
            title()
            detail()
        }
    } else {
        Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            title()
            detail()
        }
    }
}

/** Au-dessus de la page, dans la place laissée par les barres système et les onglets. */
@Composable
internal fun SosHelpBanner(sosId: String?, onVisible: (String?) -> Unit) {
    val colors = ChildThemeColors.current
    val title = stringResource(R.string.sos_notif_help_title)
    val detail = stringResource(R.string.sos_notif_help_text)
    val spoken = stringResource(R.string.sos_help_spoken, title, detail)
    val callback = rememberUpdatedState(onVisible)
    DisposableEffect(sosId) { onDispose { callback.value(null) } }
    BoxWithConstraints(
        Modifier.fillMaxWidth().background(colors.success).testTag("aide-en-route")
            .clearAndSetSemantics {
                liveRegion = LiveRegionMode.Assertive
                text = AnnotatedString(spoken)
            }.readableWidth(),
    ) {
        val density = LocalDensity.current
        val measure = rememberTextMeasurer()
        val compact = maxHeight < 300.dp
        val inset = if (compact) 4.dp else 12.dp
        val icon = if (compact) 32.dp else 48.dp
        // Réserver d'abord les secours et une partie défilable de l'accueil.
        val reserve = if (compact) 112.dp else 200.dp
        val budget = minOf(maxHeight * 0.45f, maxHeight - reserve)
        val height = with(density) { budget.roundToPx() - 2 * inset.roundToPx() }
        val width = with(density) { constraints.maxWidth - 2 * 12.dp.roundToPx() - icon.roundToPx() - 8.dp.roundToPx() }
        val limits = Constraints(maxWidth = width.coerceAtLeast(1))
        val typography = MaterialTheme.typography
        var heading = if (colors.young) typography.displaySmall else typography.headlineLarge
        var measured = measure.measure(title, heading, constraints = limits)
        // Conserver le titre entier, même agrandi. Ne le réduire que si lui seul ne tient pas.
        while ((measured.size.height > height || measured.lineCount > 2) && heading.fontSize.value > 14f) {
            val size = heading.fontSize.value - 1f
            heading = heading.copy(fontSize = size.sp, lineHeight = (size * 1.18f).sp)
            measured = measure.measure(title, heading, constraints = limits)
        }
        val body = typography.labelMedium
        val showDetail = measured.size.height + measure.measure(detail, body, constraints = limits).size.height <= height
        Row(
            Modifier.fillMaxWidth().onGloballyPositioned { node ->
                val bounds = node.boundsInWindow()
                val visible = node.size.height > 0 && bounds.height >= node.size.height - 1f &&
                    bounds.width >= node.size.width - 1f && measured.size.height <= height && !measured.hasVisualOverflow
                callback.value(if (visible) sosId else null)
            }.padding(horizontal = 12.dp, vertical = inset),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(ChildIcons.CheckCircle, contentDescription = null, tint = colors.onSuccess, modifier = Modifier.size(icon))
            Column(Modifier.weight(1f)) {
                Text(title, Modifier.testTag("titre-aide"), color = colors.onSuccess, style = heading)
                if (showDetail) Text(detail, Modifier.testTag("phrase-aide"), color = colors.onSuccess, style = body)
            }
        }
    }
}

/** Carte défilante pour les autres étapes, dont « vu ». Elle ne prouve jamais la lecture du bandeau. */
@Composable
private fun Modifier.trackSosCard(onVisible: (Float?) -> Unit): Modifier {
    val callback = rememberUpdatedState(onVisible)
    // Onglet quitté : la carte n'est plus à l'écran (null = « pas mesurée »).
    DisposableEffect(Unit) { onDispose { callback.value(null) } }
    return this.onGloballyPositioned { c ->
        // Part de la carte réellement à l'écran (boundsInWindow est rognée par la zone de défilement).
        callback.value(if (c.size.height > 0) (c.boundsInWindow().height / c.size.height).coerceIn(0f, 1f) else 0f)
    }
}

/** Le bandeau porte déjà la réponse du parent. Ne garder que les autres informations. */
@Composable
internal fun SosDetails(sos: SosUi, actions: ChildActions, onVisible: (Float?) -> Unit) {
    val hasStatus = sos.stage != null && (!sos.helpComing || sos.advice != null)
    if (sos.failed || hasStatus || sos.alreadySent || sos.showCallSomeone || sos.noPhone != SosCard.NoPhone.NONE) {
        ChildCard(Modifier.testTag("etat-sos").trackSosCard(onVisible)) { SosStatus(sos, actions) }
    }
    if (sos.extrasSosId != null) {
        ChildCard { SosExtrasCard(sosId = sos.extrasSosId, serverKnows = sos.extrasServerKnows) }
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
        if (!sos.helpComing) Text(stringResource(sos.stage), style = MaterialTheme.typography.bodyMedium, modifier = live)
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

/** Repères de test (et d'UI Automator) des textes « SOS » et « Appel d'urgence 112 ». */
const val TAG_SOS_TEXT = "texte-sos"
const val TAG_EMERGENCY_TEXT = "texte-urgence"
