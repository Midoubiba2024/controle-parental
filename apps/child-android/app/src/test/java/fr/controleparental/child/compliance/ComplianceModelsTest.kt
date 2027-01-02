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

    @Test fun reponseRedemandeeA15AnsJamaisJeteeCommeDejaEnregistree() {
        // Relecture N2 : l'enfant redonne la MÊME réponse à 15 ans ; tant qu'aucun consentement
        // n'est enregistré, ce n'est pas un doublon.
        val v = "2026-12-10"
        val assentiment = listOf(row("child_assent", true, v, "2027-01-10T10:00:00+00:00"))
        assertTrue(ComplianceModels.alreadyRecorded(assentiment, true, v))
        assertFalse(ComplianceModels.alreadyRecorded(assentiment, true, v, asConsent = true))
        val consentement = listOf(row("child_consent", true, v, "2027-02-02T10:00:00+00:00")) + assentiment
        assertTrue(ComplianceModels.alreadyRecorded(consentement, true, v, asConsent = true))
    }

    @Test fun profilFacultatifSansInterruptionDeLaSupervision() {
        for (answer in listOf(true, false)) {
            val rows = listOf(row("child_assent", answer, "2026-12-29", "2026-12-30T10:00:00Z"))
            val needed = ComplianceModels.assentNeeded("2027-01-02", rows, null)
            assertFalse(needed)
            assertFalse(ComplianceModels.shouldAutoOpen(rows, needed, false))
            assertTrue(ComplianceModels.assentNeeded("2027-01-02", rows, null,
                ComplianceModels.epochMs("2027-01-01T10:00:00Z")))
        }
        assertFalse(ComplianceModels.assentNeeded("2027-01-02", null, "2026-12-29"))
        assertTrue(ComplianceModels.assentNeeded("2027-01-02", emptyList(), null))
    }

    @Test fun ouvertureAutomatiqueSeulementApresLectureDuServeur() {
        // Constat 11 : hors ligne (lecture null), l'écran ne s'ouvre pas de lui-même…
        assertFalse(ComplianceModels.shouldAutoOpen(null, needed = true, alreadyShown = false))
        // … il s'ouvre une fois la lecture faite, s'il est attendu et pas déjà proposé.
        assertTrue(ComplianceModels.shouldAutoOpen(emptyList(), needed = true, alreadyShown = false))
        assertFalse(ComplianceModels.shouldAutoOpen(emptyList(), needed = true, alreadyShown = true))
        assertFalse(ComplianceModels.shouldAutoOpen(emptyList(), needed = false, alreadyShown = false))
    }

    @Test fun reponseConfieeATacheDeFondAvantLEnvoi() {
        // Constat 10 : la réponse est mémorisée et son envoi programmé (WorkManager) AVANT
        // l'envoi, hors coroutine de l'écran ; une file restée pleine relance la tâche.
        val ctl = RepoFiles.text("apps/child-android/app/src/main/java/fr/controleparental/child/ui/mydata/ComplianceController.kt")
        val answer = ctl.substring(ctl.indexOf("fun answer("), ctl.indexOf("fun noticeText("))
        assertTrue("record() avant scope.launch", answer.indexOf("client.record(") in 0 until answer.indexOf("scope.launch"))
        assertTrue("refresh() relance l'envoi en tâche de fond", ctl.substring(ctl.indexOf("fun refresh()"), ctl.indexOf("fun ui(")).contains("client.ensureSync()"))
        val cli = RepoFiles.text("apps/child-android/app/src/main/java/fr/controleparental/child/compliance/ComplianceClient.kt")
        val record = cli.substring(cli.indexOf("fun record("), cli.indexOf("fun ensureSync("))
        assertTrue("record() programme la tâche", record.indexOf("AssentSyncWorker.schedule") > record.indexOf("local.addAnswer"))
        // Constat 17 : filtre serveur sur les réponses de l'enfant.
        assertTrue(cli.contains("purpose=eq.supervision&basis=in."))
    }

    @Test fun a15AnsLAssentimentEstRedemandeCommeConsentement() {
        // Relecture (constat 3) : la note « 15 ans » promet que la réponse compte comme
        // consentement ; une réponse d'avant, enregistrée comme assentiment, est redemandée.
        val v = "2026-12-10"
        val avant = listOf(row("child_assent", true, v, "2027-01-10T10:00:00+00:00"))
        val note = ComplianceModels.epochMs("2027-02-01T08:00:00+00:00")!!
        assertTrue(ComplianceModels.assentNeeded(v, avant, v, note))
        // Déjà redonnée (en attente d'envoi) après la note : plus redemandée.
        assertFalse(ComplianceModels.assentNeeded(v, avant, v, note, pendingAnsweredAtMs = note + 60_000))
        // Enregistrée comme consentement : rien à redemander.
        assertFalse(ComplianceModels.assentNeeded(v, listOf(row("child_consent", true, v, "2027-02-02T10:00:00+00:00")) + avant, v, note))
        // Assentiment donné APRÈS la note (date de naissance absente côté serveur) : pas de boucle.
        assertFalse(ComplianceModels.assentNeeded(v, listOf(row("child_assent", true, v, "2027-02-03T10:00:00+00:00")), v, note))
        // Sans note « 15 ans » : comportement inchangé.
        assertFalse(ComplianceModels.assentNeeded(v, avant, v))
        val notes = listOf(
            ComplianceModels.ChildNotice("majority_soon", null, "2027-03-01T08:00:00+00:00"),
            ComplianceModels.ChildNotice("age_15", null, "2027-02-01T08:00:00+00:00"),
        )
        assertEquals(note, ComplianceModels.consentAgeSince(notes))
        assertEquals(null, ComplianceModels.consentAgeSince(notes.take(1)))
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
