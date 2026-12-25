package fr.controleparental.child.ui

import fr.controleparental.child.R
import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.compliance.RepoFiles
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.mydata.ComplianceTexts
import fr.controleparental.child.ui.mydata.JournalLabels
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 21 — « Mon journal » : chaque action connue de la console (`audit.actions`,
 * apps/parent-web/src/i18n/locales/fr.ts) a son libellé reformulé pour l'enfant
 * (JournalLabels + strings_conformite.xml) ; une action inconnue a un libellé générique,
 * jamais son code brut. Un lot qui ajoute une action côté console doit l'ajouter ici.
 */
class JournalLabelsTest {

    @Test fun chaqueActionDeLaConsoleASonLibelleEnfant() {
        val console = RepoFiles.consoleKeys("actions: {", 4)
        assertTrue("actions de la console lues : ${console.size}", console.size > 50)
        val missing = console.filter { it !in JournalLabels.LABELS }
        assertEquals("actions sans libellé enfant (JournalLabels)", emptyList<String>(), missing)
        val strings = RepoFiles.androidStrings()
        val noText = console.filter { strings["journal_action_$it"].isNullOrBlank() }
        assertEquals("actions sans texte dans strings_conformite.xml", emptyList<String>(), noText)
        // Aucun libellé orphelin (action retirée de la console).
        assertEquals(emptyList<String>(), JournalLabels.LABELS.keys.filter { it !in console })
    }

    @Test fun actionInconnueLibelleGenerique() {
        assertEquals(R.string.journal_action_unknown, ComplianceTexts.titleRes("action_venue_du_futur"))
        assertEquals(R.string.journal_action_command_locate, ComplianceTexts.titleRes("command_locate"))
    }

    private fun entry(action: String, role: String?, name: String?) =
        ComplianceModels.JournalEntry("id", action, role, name, "2026-12-09T10:00:00+00:00", null, null)

    @Test fun nomEtRoleDeLAdulte() {
        val papa = ComplianceTexts.actor(entry("command.locate", "parent", "Papa")) as UiText.Res
        assertEquals(R.string.journal_by, papa.id)
        val who = papa.args.single() as UiText.Res
        assertEquals(R.string.journal_actor_named, who.id)
        assertEquals("Papa", who.args[0])
        assertEquals(UiText.Res(R.string.journal_role_parent), who.args[1])
        // Sans nom : le rôle seul ; action de l'enfant : « toi » ; sinon l'application.
        assertEquals(UiText.Res(R.string.journal_by, listOf(UiText.Res(R.string.journal_actor_owner))), ComplianceTexts.actor(entry("geofences.insert", "owner", null)))
        assertEquals(UiText.Res(R.string.journal_by, listOf(UiText.Res(R.string.journal_actor_you))), ComplianceTexts.actor(entry("rights.requested", null, null)))
        assertEquals(UiText.Res(R.string.journal_by, listOf(UiText.Res(R.string.journal_actor_system))), ComplianceTexts.actor(entry("supervision.ended", null, null)))
    }

    /** LOT 38 — l'enfant retrouve ses choix sur ses appels (« Par toi ») et ceux de ses parents. */
    @Test fun choixSurLesAppelsVisiblesParLEnfant() {
        val toi = UiText.Res(R.string.journal_by, listOf(UiText.Res(R.string.journal_actor_you)))
        for (a in listOf("calls.accepted", "calls.refused", "calls.withdrawn")) assertEquals(a, toi, ComplianceTexts.actor(entry(a, null, null)))
        val parent = UiText.Res(R.string.journal_by, listOf(UiText.Res(R.string.journal_actor_parent)))
        for (a in listOf("calls.requested", "calls.cancelled", "calls.stopped")) assertEquals(a, parent, ComplianceTexts.actor(entry(a, "parent", null)))
        assertEquals(UiText.Res(R.string.journal_action_calls_refused), ComplianceTexts.journalRow(entry("calls.refused", null, null)).title)
    }

    /** LOT 25 — l'effacement par un parent apparaît, avec le nombre et le type, jamais le contenu. */
    @Test fun effacementDHistoriqueVisibleParLEnfant() {
        val e = ComplianceModels.parseJournal(
            """[{"id":"x","action":"history.erased","actor_role":"parent","actor_name":"Maman","created_at":"2026-12-10T10:00:00+00:00",
                 "detail":{"kind":"sos","count":8,"scope":"all","linked":{"photos":1,"positions":12}}}]""",
        )!!.single()
        assertEquals(8, e.detailCount)
        val row = ComplianceTexts.journalRow(e)
        assertEquals(UiText.Res(R.string.journal_action_history_erased), row.title)
        assertEquals(UiText.Plural(R.plurals.journal_detail_erased, 8, listOf(8, UiText.Res(R.string.journal_erased_kind_sos))), row.detail)
        // Chaque historique effaçable de la console a son nom côté enfant.
        val consoleKinds = RepoFiles.consoleKeys("kinds: {", 4)
        assertTrue("types lus dans la console : ${consoleKinds.size}", consoleKinds.size >= 11)
        assertEquals(emptyList<String>(), consoleKinds.filter { it !in ComplianceTexts.ERASED_KINDS })
        // Type venu d'un lot plus récent : libellé générique, jamais le code brut.
        val other = ComplianceTexts.erasedDetail(e.copy(detailKind = "inconnu")) as UiText.Plural
        assertEquals(UiText.Res(R.string.journal_erased_kind_other), other.args[1])
        // Autre action : pas de détail d'effacement.
        assertEquals(null, ComplianceTexts.erasedDetail(e.copy(action = "command.locate")))
    }
}
