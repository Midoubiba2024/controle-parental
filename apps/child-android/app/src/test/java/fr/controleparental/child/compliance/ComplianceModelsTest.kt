package fr.controleparental.child.compliance

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 21 — Lecture du contrat « application enfant » (docs/18 §2), données fictives. */
class ComplianceModelsTest {

    private fun row(basis: String, granted: Boolean, version: String, at: String, purpose: String = "supervision") =
        ComplianceModels.ConsentRow(purpose, basis, granted, version, at)

    @Test fun lesErreursDuContratSeLisentDansMessage() {
        assertEquals("already_pending", ComplianceModels.errorCode("""{"code":"P0001","message":"already_pending"}"""))
        assertEquals("too_many_requests", ComplianceModels.errorCode("""{"code":"P0001","message":"too_many_requests","details":null}"""))
        assertEquals("device_required", ComplianceModels.errorCode("""{"code":"42501","message":"device_required"}"""))
        // Jamais un message inconnu ou un code brut pris pour une erreur du contrat.
        assertNull(ComplianceModels.errorCode("""{"code":"P0001","message":"autre chose"}"""))
        assertNull(ComplianceModels.errorCode(""))
        assertNull(ComplianceModels.errorCode("<html>"))
    }

    @Test fun laccordEstDemandeTantQueLEnfantNARienReponduPourCetteVersion() {
        val v = "2026-12-01"
        assertTrue(ComplianceModels.assentNeeded(v, emptyList(), null))
        assertTrue("hors ligne, rien de local", ComplianceModels.assentNeeded(v, null, null))
        // Seule l'attestation du PARENT : l'enfant n'a pas répondu.
        assertTrue(ComplianceModels.assentNeeded(v, listOf(row("parental_authority", true, v, "2026-12-02T10:00:00+00:00")), null))
        // Un refus est une réponse : on ne repose pas la question.
        assertFalse(ComplianceModels.assentNeeded(v, listOf(row("child_assent", false, v, "2026-12-02T10:00:00+00:00")), null))
        assertFalse(ComplianceModels.assentNeeded(v, listOf(row("child_consent", true, v, "2026-12-02T10:00:00+00:00")), null))
        // Réponse gardée sur le téléphone (pas encore envoyée) : pas reposée.
        assertFalse(ComplianceModels.assentNeeded(v, null, v))
        // Nouvelle version des textes embarquée par une mise à jour : reposée.
        assertTrue(ComplianceModels.assentNeeded("2027-03-01", listOf(row("child_assent", true, v, "2026-12-02T10:00:00+00:00")), v))
    }

    @Test fun pasDeDoublonQuandLaReponseEstDejaEnregistree() {
        val v = "2026-12-01"
        val rows = listOf(
            row("child_assent", true, v, "2026-12-03T10:00:00+00:00"),
            row("child_assent", false, v, "2026-12-02T10:00:00+00:00"),
        )
        assertTrue(ComplianceModels.alreadyRecorded(rows, true, v))
        // La DERNIÈRE réponse compte : un refus après un accord doit être envoyé.
        assertFalse(ComplianceModels.alreadyRecorded(rows, false, v))
        assertFalse(ComplianceModels.alreadyRecorded(rows, true, "2027-03-01"))
    }

    @Test fun empreinteDuTexteAffiche() {
        val h = ComplianceModels.textHash("Titre", listOf("## Section", "- puce"))
        assertTrue(h.matches(Regex("^[0-9a-f]{64}$")))
        assertEquals(h, ComplianceModels.textHash("Titre", listOf("## Section", "- puce")))
        assertTrue(h != ComplianceModels.textHash("Titre", listOf("## Section", "- autre puce")))
    }

    @Test fun journalPagineSansDoublon() {
        val body = """[
          {"id":"b","action":"command.locate","actor_role":"parent","actor_name":"Papa","created_at":"2026-12-09T10:00:00+00:00","detail":{"kind":"locate"}},
          {"id":"a","action":"geofences.insert","actor_role":"owner","actor_name":null,"created_at":"2026-12-09T09:00:00+00:00","detail":{"label":"École"}}
        ]"""
        val page = ComplianceModels.parseJournal(body)!!
        assertEquals(listOf("b", "a"), page.map { it.id })
        assertEquals("Papa", page[0].actorName)
        assertNull(page[1].actorName)
        assertEquals("École", page[1].detailLabel)
        assertEquals("command_locate", ComplianceModels.actionKey(page[0].action))
        assertEquals("2026-12-09T09:00:00+00:00" to "a", ComplianceModels.nextCursor(page, 2))
        assertNull("page incomplète : c'est la fin", ComplianceModels.nextCursor(page, 30))
        assertEquals(listOf("b", "a"), ComplianceModels.mergePages(page, page).map { it.id })
        assertNull(ComplianceModels.parseJournal("pas du json"))
    }

    @Test fun demandesEtNoteBornee() {
        val rows = ComplianceModels.parseRequests(
            """[{"id":"r1","kind":"erasure","status":"pending","child_note":"S'il te plaît","response_note":null,"handled_at":null,"created_at":"2026-12-09T10:00:00+00:00"},
                {"id":"r0","kind":"access","status":"declined","child_note":null,"response_note":"Pas tout de suite","handled_at":"2026-12-08T10:00:00+00:00","created_at":"2026-12-07T10:00:00+00:00"}]""",
        )!!
        assertTrue(ComplianceModels.hasPending(rows, ComplianceModels.RequestKind.ERASURE))
        assertFalse(ComplianceModels.hasPending(rows, ComplianceModels.RequestKind.ACCESS))
        assertEquals("Pas tout de suite", rows[1].responseNote)
        assertEquals(500, ComplianceModels.cleanNote("x".repeat(800))!!.length)
        assertNull(ComplianceModels.cleanNote("   "))
    }

    @Test fun notesSurLAge() {
        val notes = ComplianceModels.parseNotices(
            """[{"kind":"majority_soon","payload":{"days_left":30,"date":"2027-01-08"},"created_at":"2026-12-09T03:00:00+00:00"},
                {"kind":"age_15","payload":{"age":15},"created_at":"2026-01-01T03:00:00+00:00"}]""",
        )!!
        assertEquals("2027-01-08", notes[0].date)
        assertNull(notes[1].date)
    }

    @Test fun causeMajoriteSeulementPourLeMessage() {
        assertTrue(ComplianceModels.majorityCause("""{"state":"removed","reason":"parent_removed","cause":"majority"}"""))
        assertFalse(ComplianceModels.majorityCause("""{"state":"removed","reason":"parent_removed"}"""))
        assertFalse(ComplianceModels.majorityCause("""{"state":"active","cause":"majority"}"""))
        assertFalse(ComplianceModels.majorityCause(null))
        // Le VERDICT ne dépend que de `reason` : `cause` seule ne retire jamais l'appareil.
        val sansRaison = fr.controleparental.child.data.DeviceCheck.classify(
            fr.controleparental.child.data.DeviceCheck.Reply.Ok("""{"state":"removed","cause":"majority"}"""), null, sameEnrollment = true,
        )
        assertTrue(sansRaison != fr.controleparental.child.data.DeviceCheck.Verdict.REMOVED)
        val avecRaison = fr.controleparental.child.data.DeviceCheck.classify(
            fr.controleparental.child.data.DeviceCheck.Reply.Ok("""{"state":"removed","reason":"parent_removed","cause":"majority"}"""), null, sameEnrollment = true,
        )
        assertEquals(fr.controleparental.child.data.DeviceCheck.Verdict.REMOVED, avecRaison)
    }
}
