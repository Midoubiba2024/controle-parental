package fr.controleparental.child.update

import fr.controleparental.child.attention.AttentionPolicy
import fr.controleparental.child.update.UpdatePolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 19b — La mise à jour automatique (qui tue le processus en s'installant) attend la
 * fin d'une sonnerie, d'une carte « message Important » à l'écran ou de la retenue
 * « urgence » (112 touché, composeur vu, 2 min ensuite). Report SEULEMENT : elle reprend
 * d'elle-même dès que le téléphone est libre, après l'attente habituelle ; une carte
 * oubliée à l'écran ne la retient pas plus de 2 h. Données fictives.
 */
class UpdateWaitsForAttentionTest {

    private val cert = "c".repeat(64)
    private val manifest = UpdatePolicy.Manifest(
        101, "0.1.0 (build 101)", "https://exemple.fr/app-101.apk", "a".repeat(64), 12_000_000L, cert,
    )
    private val wall = 1_800_000_000_000L
    /** Essai dont l'instant « pas avant » est passé : prêt à démarrer si rien n'occupe le téléphone. */
    private val ready = UpdatePolicy.Attempts(notBeforeWallMs = wall - 1)
    private val start = 50_000_000L
    private val minute = 60_000L
    private val calm = UpdatePolicy.Signals()

    private fun decide(busy: UpdatePolicy.Busy, nowElapsed: Long) =
        UpdatePolicy.decide(100, manifest, cert, true, busy, ready, nowElapsed, wall, forced = false)

    /** Passages du service toutes les 15 s, de [from] à [to] exclus, avec les mêmes signaux. */
    private fun UpdatePolicy.BusyTracker.passages(s: UpdatePolicy.Signals, from: Long, to: Long, draw: Double = 0.0): UpdatePolicy.Observation {
        var t = from
        var last = observe(s, t) { draw }
        while (t + 15_000L < to) {
            t += 15_000L
            last = observe(s, t) { draw }
        }
        return last
    }

    /** Pour une cause donnée : attente pendant, attente juste après, reprise une fois libre. */
    private fun waitsThenResumes(cause: UpdatePolicy.Signals, label: String) {
        val tracker = UpdatePolicy.BusyTracker()
        // Calme avant : l'installation partirait.
        val before = tracker.observe(calm, start) { 0.0 }
        assertEquals(label, Action.DOWNLOAD_AND_INSTALL, decide(before.busy, start).action)
        // Pendant : on attend (rien n'est abandonné : WAIT_START garde l'instant « pas avant »).
        val during = tracker.passages(cause, start + 15_000L, start + 5 * minute)
        assertFalse(label, during.episodeEnded)
        val d = decide(during.busy, start + 5 * minute)
        assertEquals(label, Action.WAIT_START, d.action)
        assertFalse(label, UpdatePolicy.clearsNotBefore(d.action))
        // Fin : un seul épisode clos, attente tirée (ici 3 min + 0,5 × 27 min).
        val end = start + 5 * minute
        val ended = tracker.observe(calm, end) { 0.5 }
        assertTrue(label, ended.episodeEnded)
        val quiet = UpdatePolicy.quietAfterBusyMs(0.5)
        assertEquals(label, quiet, ended.busy.quietAfterMs)
        assertEquals(label, Action.WAIT_START, decide(ended.busy, end + quiet - 1).action)
        // Libre et attente écoulée : la mise à jour reprend D'ELLE-MÊME.
        val later = tracker.passages(calm, end + 15_000L, end + quiet + 15_000L, draw = 0.99)
        assertFalse("$label : pas de nouvel épisode au calme", later.episodeEnded)
        assertEquals(label, quiet, later.busy.quietAfterMs)
        assertEquals(label, Action.DOWNLOAD_AND_INSTALL, decide(later.busy, end + quiet).action)
    }

    @Test fun uneSonnerieEnCoursRetientLaMiseAJourPuisElleReprend() =
        waitsThenResumes(calm.copy(ringing = true), "sonnerie")

    @Test fun uneCarteImportantAffichéeRetientLaMiseAJourPuisElleReprend() =
        waitsThenResumes(calm.copy(importantCardShown = true), "carte Important")

    @Test fun laRetenueDeDeuxMinutesAprèsLe112RetientLaMiseAJourPuisElleReprend() =
        waitsThenResumes(calm.copy(emergencyHold = true), "retenue urgence (112)")

    @Test fun sosEtAppelGardentLeurEffet() {
        waitsThenResumes(calm.copy(sosLive = true), "SOS")
        waitsThenResumes(calm.copy(callActive = true), "appel")
    }

    @Test fun chaqueCauseSeuleSuffitÀOccuperLeTéléphone() {
        val base = UpdatePolicy.Busy(sosLive = false, callActive = false, lastBusyEndedElapsedMs = null)
        assertFalse(UpdatePolicy.isBusy(base, start))
        for (b in listOf(base.copy(ringing = true), base.copy(emergencyHold = true), base.copy(importantCard = true))) {
            assertTrue("$b", UpdatePolicy.isBusy(b, start))
            assertEquals("$b", Action.WAIT_START, decide(b, start).action)
        }
    }

    @Test fun lesCausesQuiSeSuiventFormentUnSeulÉpisode() {
        // Sonnerie → l'enfant touche « 112 » (sonnerie coupée, retenue 2 min) → carte Important :
        // une seule attente tirée, à la toute fin.
        val tracker = UpdatePolicy.BusyTracker()
        var t = start
        val steps = listOf(calm.copy(ringing = true), calm.copy(ringing = true, emergencyHold = true),
            calm.copy(emergencyHold = true), calm.copy(importantCardShown = true))
        for (s in steps) {
            val o = tracker.passages(s, t, t + 2 * minute)
            assertFalse("$s", o.episodeEnded)
            assertEquals("$s", Action.WAIT_START, decide(o.busy, t + 2 * minute).action)
            t += 2 * minute
        }
        assertTrue(tracker.observe(calm, t) { 0.0 }.episodeEnded)
        assertFalse(tracker.observe(calm, t + 15_000L) { 0.0 }.episodeEnded)
    }

    @Test fun uneCarteOubliéeÀLÉcranNeRetientPasLaMiseAJourPlusDeDeuxHeures() {
        assertEquals(2 * 60 * minute, UpdatePolicy.IMPORTANT_CARD_MAX_DEFER_MS)
        val tracker = UpdatePolicy.BusyTracker()
        val shown = calm.copy(importantCardShown = true)
        val cap = start + UpdatePolicy.IMPORTANT_CARD_MAX_DEFER_MS
        val justBefore = tracker.passages(shown, start, cap)
        assertTrue(justBefore.busy.importantCard)
        assertEquals(Action.WAIT_START, decide(justBefore.busy, cap - 1).action)
        // Plafond atteint, carte toujours là : l'épisode se clôt, attente habituelle, puis reprise.
        val atCap = tracker.observe(shown, cap) { 0.0 }
        assertFalse(atCap.busy.importantCard)
        assertTrue(atCap.episodeEnded)
        val q = UpdatePolicy.QUIET_AFTER_BUSY_MS
        assertEquals(Action.WAIT_START, decide(atCap.busy, cap + q - 1).action)
        val after = tracker.passages(shown, cap + 15_000L, cap + q + 15_000L)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(after.busy, cap + q).action)
        // Une sonnerie ou la retenue « urgence » retiennent toujours, plafond ou non.
        assertEquals(Action.WAIT_START, decide(tracker.observe(shown.copy(ringing = true), cap + q) { 0.0 }.busy, cap + q).action)
    }

    @Test fun uneNouvelleCarteRepartDeZéro() {
        // Le plafond compte un affichage CONTINU : carte lue puis nouveau message = nouvelle retenue.
        val tracker = UpdatePolicy.BusyTracker()
        val shown = calm.copy(importantCardShown = true)
        tracker.passages(shown, start, start + UpdatePolicy.IMPORTANT_CARD_MAX_DEFER_MS + minute)
        tracker.observe(calm, start + UpdatePolicy.IMPORTANT_CARD_MAX_DEFER_MS + 2 * minute) { 0.0 }
        val again = tracker.observe(shown, start + UpdatePolicy.IMPORTANT_CARD_MAX_DEFER_MS + 3 * minute) { 0.0 }
        assertTrue(again.busy.importantCard)
        assertFalse(UpdatePolicy.importantCardBlocks(null, start))
        assertTrue("date future = vient d'apparaître", UpdatePolicy.importantCardBlocks(start + minute, start))
    }

    @Test fun seuleLaCarteMessageCompteCommeCarteImportant() {
        val ring = "ring"
        assertFalse(AttentionPolicy.importantCardShown(false, null, ring))
        assertFalse("écran de sonnerie : c'est la sonnerie qui retient", AttentionPolicy.importantCardShown(false, ring, ring))
        assertTrue(AttentionPolicy.importantCardShown(true, null, ring))
        assertTrue(AttentionPolicy.importantCardShown(false, "msg-lea-1", ring))
    }
}
