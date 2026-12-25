package fr.controleparental.child.ui

import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.mydata.AssentResult
import fr.controleparental.child.ui.mydata.AssentUi
import fr.controleparental.child.ui.mydata.CallConsentUi
import fr.controleparental.child.ui.mydata.ComplianceTexts
import fr.controleparental.child.ui.mydata.ComplianceUi
import fr.controleparental.child.ui.mydata.JournalUi
import fr.controleparental.child.ui.mydata.MyDataPage
import fr.controleparental.child.ui.mydata.NoticeDoc
import fr.controleparental.child.ui.mydata.NoticeUi
import fr.controleparental.child.ui.mydata.RequestsUi

/** LOT 21 — États fictifs des pages « Tes droits » (famille DURAND, Léa) pour les captures. */
object ComplianceFixtures {

    private val journal = ComplianceModels.parseJournal(
        """[
          {"id":"j3","action":"command.locate","actor_role":"parent","actor_name":"Papa","created_at":"2026-12-09T17:42:00+00:00","detail":{}},
          {"id":"j2","action":"geofences.insert","actor_role":"owner","actor_name":"Maman","created_at":"2026-12-09T08:10:00+00:00","detail":{"label":"École"}},
          {"id":"j1","action":"consent.child_recorded","actor_role":null,"actor_name":null,"created_at":"2026-12-08T19:00:00+00:00","detail":{}},
          {"id":"j0","action":"action.inconnue","actor_role":null,"actor_name":null,"created_at":"2026-12-08T18:00:00+00:00","detail":{}}
        ]""",
    )!!

    private val requests = ComplianceModels.parseRequests(
        """[
          {"id":"r2","kind":"erasure","status":"pending","child_note":"Je voudrais qu'on efface mes anciennes positions.","response_note":null,"handled_at":null,"created_at":"2026-12-09T10:00:00+00:00"},
          {"id":"r1","kind":"access","status":"declined","child_note":null,"response_note":"On regarde ensemble ce week-end.","handled_at":"2026-12-07T10:00:00+00:00","created_at":"2026-12-06T10:00:00+00:00"}
        ]""",
    )!!

    fun assent(young: Boolean, result: AssentResult? = null) = ComplianceUi(
        page = MyDataPage.ASSENT,
        assent = AssentUi(
            doc = if (young) NoticeDoc.CHILD6 else NoticeDoc.CHILD11, teen = false, version = "2026-12-01",
            needed = result == null, lastAnswer = null, pending = false, result = result,
        ),
    )

    val journalPage = ComplianceUi(
        page = MyDataPage.JOURNAL,
        journal = JournalUi(rows = journal.map(ComplianceTexts::journalRow), hasMore = true, loaded = true),
    )

    val requestsPage = ComplianceUi(
        page = MyDataPage.REQUESTS,
        requests = RequestsUi(rows = requests.map(ComplianceTexts::requestRow), loaded = true),
    )

    /** LOT 38 — écran d'accord sur les appels. */
    fun calls(calls: CallConsentUi) = ComplianceUi(page = MyDataPage.CALLS, calls = calls)

    /** « Mes données » : carte « Tes droits » (réponse attendue) et note « 18 ans bientôt ». */
    val rights = ComplianceUi(
        assent = AssentUi(NoticeDoc.CHILD11, teen = false, version = "2026-12-01", needed = true, lastAnswer = null, pending = false),
        requests = RequestsUi(rows = requests.map(ComplianceTexts::requestRow), loaded = true),
        notices = listOf(NoticeUi("majority_soon", "2027-03-14")),
        calls = CallConsentUi(asked = true),
    )

    fun with(state: ChildUiState, compliance: ComplianceUi) = state.copy(compliance = compliance)

    fun young(state: ChildUiState) = state.profile == AgeProfile.YOUNG_CHILD
}
