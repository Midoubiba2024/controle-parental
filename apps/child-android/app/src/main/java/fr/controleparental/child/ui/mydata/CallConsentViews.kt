package fr.controleparental.child.ui.mydata

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.CardButton
import fr.controleparental.child.ui.components.CardTitle
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.PrimaryButton
import fr.controleparental.child.ui.components.ScreenHeader
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.mydata.CallConsentUi.State
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import java.time.ZoneId

/**
 * LOT 38 — Écran d'accord sur les appels : ce que les parents verraient, ce qu'ils ne verront
 * jamais, puis deux boutons de MÊME importance. Page de l'application comme les autres :
 * l'onglet « Accueil », où sont le SOS et le 112, reste à l'écran.
 */
@Composable
internal fun CallConsentPage(calls: CallConsentUi, actions: ChildActions) {
    ScreenHeader(stringResource(if (calls.on) R.string.calls_entry_title else R.string.calls_title))
    if (calls.done || calls.state != State.OFF) StateCard(calls)
    if (calls.on || calls.done) {
        if (calls.state == State.NO_PERMISSION) {
            Permission(calls.permissionBlocked, actions)
        } else if (calls.done) {
            PrimaryButton(
                stringResource(R.string.assent_back_home), onClick = { actions.closePageToHome() },
                icon = ChildIcons.Home, modifier = Modifier.testTag("appels-retour-accueil"),
            )
        }
        if (calls.on) Choice(R.string.calls_stop, "appels-arreter") { actions.answerCalls(false) }
        if (!calls.done) Explanation()
    } else {
        Text(
            stringResource(if (calls.asked) R.string.calls_intro_asked else R.string.calls_intro),
            style = MaterialTheme.typography.bodyMedium,
        )
        Explanation()
        Choice(R.string.calls_accept, "appels-oui", enabled = calls.canAccept) { actions.answerCalls(true) }
        Choice(R.string.calls_refuse, "appels-non") { actions.answerCalls(false) }
    }
}

/** Même forme, même taille, même couleur pour chaque réponse : aucune n'est mise en avant. */
@Composable
private fun Choice(label: Int, tag: String, enabled: Boolean = true, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag(tag),
        shape = RoundedCornerShape(16.dp),
    ) { Text(stringResource(label), style = MaterialTheme.typography.labelLarge) }
}

@Composable
private fun StateCard(calls: CallConsentUi) {
    val c = ChildThemeColors.current
    val (color, ink) = when {
        calls.state == State.SHARED -> c.successSoft to c.successInk
        calls.state == State.OFF -> c.neutralBg to c.neutralInk
        else -> c.warningBg to c.warningInk
    }
    ChildCard(color = color, contentColor = ink, borderColor = null, radius = 18.dp) {
        Text(
            calls.stateText(ZoneId.systemDefault()).text(),
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("appels-etat"),
        )
    }
}

/** L'autorisation d'Android vient après l'accord ; si Android ne la demande plus, le chemin des réglages. */
@Composable
private fun Permission(blocked: Boolean, actions: ChildActions) {
    if (blocked) Text(stringResource(R.string.calls_permission_blocked), style = MaterialTheme.typography.bodyMedium)
    PrimaryButton(
        stringResource(if (blocked) R.string.open_app_info else R.string.calls_permission_action),
        onClick = { actions.allowCallLog() },
        modifier = Modifier.testTag("appels-autorisation"),
    )
}

/** Le texte que l'enfant lit avant de répondre ; son empreinte part avec l'accord (ComplianceController). */
internal val CALLS_EXPLAINED = listOf(
    R.string.calls_seen_title to R.array.calls_seen_lines,
    R.string.calls_never_title to R.array.calls_never_lines,
    R.string.calls_know_title to R.array.calls_know_lines,
)

@Composable
private fun Explanation() {
    CALLS_EXPLAINED.forEach { (title, lines) ->
        ChildCard {
            CardTitle(stringResource(title))
            stringArrayResource(lines).forEach {
                Text(stringResource(R.string.mydata_list_item, it), style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

/**
 * « Réglages » : l'interrupteur, toujours là, coupé tant que l'enfant ne l'a pas activé. Couper
 * agit tout de suite ; activer ouvre l'écran d'accord, car on ne dit pas oui sans avoir lu.
 * Le titre se touche aussi : s'il dépasse seul de la barre d'onglets, couper fait remonter la
 * carte, pour que l'enfant voie que c'est fait.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CallConsentCard(calls: CallConsentUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    val inView = remember { BringIntoViewRequester() }
    var cut by remember { mutableStateOf(false) }
    // Au toucher, puis avec le texte de la carte coupée : il est plus long, et n'est mesuré qu'à l'image suivante.
    LaunchedEffect(cut, calls.on) {
        if (!cut) return@LaunchedEffect
        withFrameNanos {}
        inView.bringIntoView()
        if (!calls.on) cut = false
    }
    ChildCard {
        Column(
            Modifier.fillMaxWidth().bringIntoViewRequester(inView).testTag("appels-interrupteur").toggleable(calls.on, role = Role.Switch) { on ->
                if (on) {
                    actions.openPage(MyDataPage.CALLS)
                } else {
                    actions.answerCalls(false)
                    cut = true
                }
            },
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            CardTitle(stringResource(R.string.calls_card_title), ChildIcons.Phone)
            Row(Modifier.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    calls.stateText(ZoneId.systemDefault()).text(), Modifier.weight(1f),
                    style = MaterialTheme.typography.bodySmall, color = c.inkSecondary,
                )
                Spacer(Modifier.width(12.dp))
                Switch(checked = calls.on, onCheckedChange = null)
            }
            if (!calls.on) {
                Text(stringResource(R.string.calls_card_detail), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
            }
        }
        if (calls.asked) {
            Text(
                stringResource(R.string.calls_asked),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                color = c.warningInk,
            )
        }
        CardButton(
            stringResource(if (calls.asked) R.string.calls_read_and_answer else R.string.calls_read_more),
            onClick = { actions.openPage(MyDataPage.CALLS) },
            modifier = Modifier.testTag("appels-ouvrir"),
        )
    }
}
