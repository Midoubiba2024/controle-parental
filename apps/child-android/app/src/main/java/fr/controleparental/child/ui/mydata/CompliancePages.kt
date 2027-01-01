package fr.controleparental.child.ui.mydata

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.ui.ChildActions
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.CardButton
import fr.controleparental.child.ui.components.CardTitle
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.Pill
import fr.controleparental.child.ui.components.PrimaryButton
import fr.controleparental.child.ui.components.ScreenHeader
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.PillStyle
import fr.controleparental.child.ui.model.text
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import android.text.format.DateFormat
import androidx.compose.ui.platform.LocalContext
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Date

/**
 * LOT 21 — Pages ouvertes depuis « Mes données » (et l'écran d'accord après
 * l'appairage). « Retour » (ou le geste retour) referme la page ; toucher un onglet aussi :
 * « Accueil », toujours à l'écran, montre le SOS et l'appel d'urgence (112) en un appui.
 */
@Composable
fun CompliancePage(compliance: ComplianceUi, actions: ChildActions) {
    BackHandler { actions.closePage() }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        TextButton(onClick = { actions.closePage() }, modifier = Modifier.heightIn(min = 48.dp).testTag("page-retour")) {
            Text(stringResource(R.string.page_back), style = MaterialTheme.typography.labelMedium)
        }
        when (compliance.page) {
            MyDataPage.ASSENT -> compliance.assent?.let { AssentPage(it, actions) }
            MyDataPage.JOURNAL -> JournalPage(compliance.journal, actions)
            MyDataPage.REQUESTS -> RequestsPage(compliance.requests, actions)
            MyDataPage.CALLS -> compliance.calls?.let { CallConsentPage(it, actions) }
            MyDataPage.NONE -> Unit
        }
    }
}

// --- Accord -------------------------------------------------------------------------------

@Composable
private fun AssentPage(assent: AssentUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    val (titleRes, linesRes) = when (assent.doc) {
        NoticeDoc.CHILD6 -> R.string.notice_child6_title to R.array.notice_child6_lines
        NoticeDoc.CHILD11 -> R.string.notice_child11_title to R.array.notice_child11_lines
    }
    ScreenHeader(stringResource(R.string.assent_title))
    Text(
        stringResource(if (assent.doc == NoticeDoc.CHILD6) R.string.assent_intro_young else R.string.assent_intro_older),
        style = MaterialTheme.typography.bodyMedium,
    )
    ChildCard {
        Text(
            stringResource(titleRes),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.semantics { heading() },
        )
        NoticeLines(stringArrayResource(linesRes).toList())
        Text(stringResource(R.string.assent_version, assent.version), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
    }
    if (assent.teen) {
        Text(stringResource(R.string.assent_teen_consent), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold))
    }
    Text(stringResource(R.string.assent_refusal_note), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
    val result = assent.result
    if (assent.stage == AssentStage.DONE && result != null) {
        // LOT 24 — Réponse enregistrée : la confirmation, puis UNE action principale pour
        // sortir. Changer d'avis reste possible, en action secondaire discrète.
        ChildCard(color = c.successSoft, contentColor = c.successInk, borderColor = null, radius = 18.dp) {
            Text(
                stringResource(
                    when (result) {
                        AssentResult.GRANTED -> R.string.assent_done_granted
                        AssentResult.REFUSED -> R.string.assent_done_refused
                        AssentResult.QUEUED -> R.string.assent_queued
                    },
                ),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("accord-resultat"),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        PrimaryButton(
            stringResource(R.string.assent_back_home),
            onClick = { actions.closePageToHome() },
            icon = ChildIcons.Home,
            modifier = Modifier.testTag("accord-retour-accueil"),
        )
        TextButton(
            onClick = { actions.changeAssent() },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("accord-changer"),
        ) {
            Text(stringResource(R.string.assent_change), style = MaterialTheme.typography.labelMedium)
        }
        return
    }
    PrimaryButton(
        stringResource(R.string.assent_accept),
        onClick = { actions.answerAssent(true) },
        enabled = assent.stage == AssentStage.CHOOSE,
        icon = ChildIcons.Check,
        modifier = Modifier.testTag("accord-oui"),
    )
    OutlinedButton(
        onClick = { actions.answerAssent(false) },
        enabled = assent.stage == AssentStage.CHOOSE,
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("accord-non"),
        shape = RoundedCornerShape(16.dp),
    ) { Text(stringResource(R.string.assent_refuse), style = MaterialTheme.typography.labelLarge) }
    if (assent.changing) {
        // LOT 24 — l'enfant voulait changer d'avis et se ravise : sa réponse reste telle quelle.
        TextButton(onClick = { actions.keepAssent() }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("accord-garder")) {
            Text(stringResource(R.string.assent_keep), style = MaterialTheme.typography.labelMedium)
        }
    } else if (result == null) {
        TextButton(onClick = { actions.closePage() }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("accord-plus-tard")) {
            Text(stringResource(R.string.assent_later), style = MaterialTheme.typography.labelMedium)
        }
    }
}

/** Lignes d'une notice : « ## » titre de section, « - » puce, sinon paragraphe. */
@Composable
private fun NoticeLines(lines: List<String>) {
    lines.forEach { line ->
        when {
            line.startsWith("## ") -> Text(
                line.removePrefix("## "),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.ExtraBold),
                modifier = Modifier.padding(top = 6.dp).semantics { heading() },
            )
            line.startsWith("- ") -> Text(
                stringResource(R.string.mydata_list_item, line.removePrefix("- ")),
                style = MaterialTheme.typography.bodyMedium,
            )
            else -> Text(line, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

// --- Mon journal -------------------------------------------------------------------------

@Composable
private fun JournalPage(journal: JournalUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    ScreenHeader(stringResource(R.string.journal_title))
    Text(stringResource(R.string.journal_intro), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
    if (journal.rows.isEmpty() && journal.loaded && !journal.error) {
        Text(stringResource(R.string.journal_empty), style = MaterialTheme.typography.bodyMedium)
    }
    journal.rows.forEach { row ->
        ChildCard(padding = 14.dp) {
            Text(
                row.title.text(),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                modifier = Modifier.testTag("journal-entree"),
            )
            row.detail?.let { Text(it.text(), style = MaterialTheme.typography.bodySmall) }
            Text(
                listOfNotNull(row.actor.text(), row.atMs?.let { dateTime(it) }).joinToString(stringResource(R.string.list_separator)),
                style = MaterialTheme.typography.bodySmall,
                color = c.inkSecondary,
            )
        }
    }
    if (journal.error) {
        Text(
            stringResource(R.string.journal_error),
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
        CardButton(stringResource(R.string.journal_retry), onClick = { actions.reloadJournal() })
    } else if (journal.hasMore) {
        CardButton(stringResource(R.string.journal_more), onClick = { actions.loadMoreJournal() }, enabled = !journal.loading)
    } else if (journal.loaded && journal.rows.isNotEmpty()) {
        Text(stringResource(R.string.journal_end), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
    }
}

// --- Mes demandes ------------------------------------------------------------------------

@Composable
private fun RequestsPage(requests: RequestsUi, actions: ChildActions) {
    val c = ChildThemeColors.current
    var note by rememberSaveable { mutableStateOf("") }
    ScreenHeader(stringResource(R.string.requests_title))
    Text(stringResource(R.string.requests_intro), style = MaterialTheme.typography.bodyMedium)
    OutlinedTextField(
        value = note,
        onValueChange = { note = it.take(ComplianceModels.NOTE_MAX) },
        label = { Text(stringResource(R.string.requests_note_label)) },
        supportingText = { Text(stringResource(R.string.requests_note_counter, note.length, ComplianceModels.NOTE_MAX)) },
        modifier = Modifier.fillMaxWidth().testTag("demande-mot"),
        minLines = 2,
    )
    listOf(
        Triple(ComplianceModels.RequestKind.ACCESS, R.string.requests_kind_access, R.string.requests_kind_access_hint),
        Triple(ComplianceModels.RequestKind.ERASURE, R.string.requests_kind_erasure, R.string.requests_kind_erasure_hint),
    ).forEach { (kind, title, hint) ->
        ChildCard {
            CardTitle(stringResource(title), if (kind == ComplianceModels.RequestKind.ACCESS) ChildIcons.Eye else ChildIcons.File)
            Text(stringResource(hint), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
            if (requests.pendingOf(kind)) {
                Text(stringResource(R.string.requests_already_pending_hint), style = MaterialTheme.typography.bodySmall)
            } else {
                CardButton(
                    stringResource(if (requests.sending) R.string.requests_sending else R.string.requests_send),
                    onClick = { actions.submitDataRequest(kind, note); note = "" },
                    enabled = !requests.sending,
                    modifier = Modifier.testTag("demande-envoyer-${kind.wire}"),
                )
            }
        }
    }
    requests.message?.let {
        Text(
            it.text(),
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (requests.messageIsError) FontWeight.Bold else FontWeight.Normal),
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("demande-message"),
        )
    }
    ChildCard {
        CardTitle(stringResource(R.string.requests_list_title))
        when {
            requests.loadError -> Text(stringResource(R.string.requests_error_load), style = MaterialTheme.typography.bodyMedium)
            requests.rows.isEmpty() && requests.loaded -> Text(stringResource(R.string.requests_none), style = MaterialTheme.typography.bodyMedium)
        }
        requests.rows.forEach { r -> RequestRow(r, requests.cancelling == r.id, actions) }
    }
}

@Composable
private fun RequestRow(r: RequestRowUi, cancelling: Boolean, actions: ChildActions) {
    val c = ChildThemeColors.current
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(if (r.kind == ComplianceModels.RequestKind.ERASURE) R.string.requests_kind_erasure else R.string.requests_kind_access),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                modifier = Modifier.weight(1f),
            )
            Pill(r.status.text(), if (r.pending) PillStyle.WARNING else PillStyle.TEAL)
        }
        r.sentAtMs?.let { Text(stringResource(R.string.requests_sent_on, dateTime(it)), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary) }
        r.childNote?.let { Text(stringResource(R.string.requests_your_note, it), style = MaterialTheme.typography.bodySmall) }
        r.answeredAtMs?.takeIf { !r.pending }?.let {
            Text(stringResource(R.string.requests_answered_on, dateTime(it)), style = MaterialTheme.typography.bodySmall, color = c.inkSecondary)
        }
        r.responseNote?.let { Text(stringResource(R.string.requests_parent_answer, it), style = MaterialTheme.typography.bodyMedium) }
        if (r.pending) {
            OutlinedButton(
                onClick = { actions.cancelDataRequest(r.id) },
                enabled = !cancelling,
                modifier = Modifier.heightIn(min = 48.dp).testTag("demande-retirer"),
            ) { Text(stringResource(R.string.requests_cancel), style = MaterialTheme.typography.labelMedium) }
        }
    }
}

// --- Entrées dans « Mes données » --------------------------------------------------------

/**
 * Carte « Tes droits » de « Mes données » : ton avis (relire la notice, changer de
 * réponse), « Mon journal », « Mes demandes » ; puis les notes sur l'âge.
 */
@Composable
fun RightsSection(compliance: ComplianceUi, actions: ChildActions, onOpenDevice: () -> Unit = {}) {
    val c = ChildThemeColors.current
    if (compliance.notices.isNotEmpty()) {
        ChildCard(color = c.neutralBg, contentColor = c.neutralInk, borderColor = null, radius = 18.dp) {
            CardTitle(stringResource(R.string.notices_title), ChildIcons.Info, color = c.neutralInk)
            compliance.notices.forEach { n -> Text(noticeText(n), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.testTag("note-age")) }
        }
    }
    ChildCard {
        CardTitle(stringResource(R.string.rights_card_title), ChildIcons.Lock)
        compliance.assent?.let { a ->
            EntryRow(
                ChildIcons.Check,
                stringResource(R.string.rights_assent_title),
                stringResource(
                    when {
                        a.pending -> R.string.rights_assent_pending
                        a.lastAnswer == true -> R.string.rights_assent_yes
                        a.lastAnswer == false -> R.string.rights_assent_no
                        else -> R.string.rights_assent_none
                    },
                ),
                highlight = a.needed,
                tag = "droits-avis",
            ) { actions.openPage(MyDataPage.ASSENT) }
        }
        compliance.calls?.let {
            EntryRow(
                ChildIcons.Phone,
                stringResource(R.string.calls_entry_title),
                stringResource(if (it.asked) R.string.calls_entry_asked else if (it.on) R.string.calls_entry_on else R.string.calls_entry_off),
                highlight = it.asked,
                tag = "droits-appels",
            ) { actions.openPage(MyDataPage.CALLS) }
        }
        EntryRow(ChildIcons.Rules, stringResource(R.string.rights_journal_title), stringResource(R.string.rights_journal_summary), tag = "droits-journal") {
            actions.openPage(MyDataPage.JOURNAL)
        }
        EntryRow(
            ChildIcons.File,
            stringResource(R.string.rights_requests_title),
            stringResource(if (compliance.requests.anyPending) R.string.rights_requests_pending else R.string.rights_requests_summary),
            tag = "droits-demandes",
        ) { actions.openPage(MyDataPage.REQUESTS) }
        // Les notices renvoient à « Appareil » pour arrêter un partage : la roue du haut ne dit pas son nom.
        EntryRow(ChildIcons.Settings, stringResource(R.string.nav_settings), stringResource(R.string.rights_device_summary), tag = "droits-appareil", onClick = onOpenDevice)
    }
}

@Composable
private fun EntryRow(icon: ImageVector, title: String, summary: String, highlight: Boolean = false, tag: String, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onClick).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(24.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold))
            Text(
                summary,
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = if (highlight) FontWeight.Bold else FontWeight.Normal),
                color = if (highlight) c.warningInk else c.inkSecondary,
            )
        }
        Icon(ChildIcons.ChevronRight, contentDescription = null, tint = c.inkSecondary, modifier = Modifier.size(22.dp))
    }
}

@Composable
private fun noticeText(n: NoticeUi): String = when (n.kind) {
    "majority_soon" -> n.dateIso?.let { iso ->
        runCatching { LocalDate.parse(iso).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG)) }.getOrNull()
    }?.let { stringResource(R.string.notice_majority_soon, it) } ?: stringResource(R.string.notice_majority_soon_nodate)
    "age_15" -> stringResource(R.string.notice_age_15)
    else -> stringResource(R.string.notice_profile_changed)
}

@Composable
private fun dateTime(ms: Long): String {
    val context = LocalContext.current
    val date = Date(ms)
    return stringResource(R.string.home_date_time,
        DateFormat.getMediumDateFormat(context).format(date), DateFormat.getTimeFormat(context).format(date))
}
