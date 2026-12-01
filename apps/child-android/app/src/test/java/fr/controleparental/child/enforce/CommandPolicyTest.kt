package fr.controleparental.child.enforce

import fr.controleparental.child.enforce.CommandPolicy.Outcome
import fr.controleparental.child.location.CheckInResult
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 13d — commandes : date limite, durée de pause, résultat rapporté. Données fictives. */
class CommandPolicyTest {

    private val min = 60_000L

    @Test fun pullIsParsedInOrderAndUnreadableEntriesAreSkipped() {
        val body = """[
          {"id":"c1","type":"pause","payload":{"duration_minutes":15},"remaining_ms":840000},
          {"type":"ring"},
          {"id":"c2","type":"ring","payload":null,"remaining_ms":0},
          "n'importe quoi"
        ]"""
        val cmds = CommandPolicy.parsePull(body)
        assertEquals(listOf("c1", "c2"), cmds.map { it.id })
        assertEquals(14 * min, cmds[0].remainingMs)
        assertEquals(15, cmds[0].payload.getInt("duration_minutes"))
        assertEquals(0, cmds[1].payload.length())
        assertEquals(emptyList<CommandPolicy.Command>(), CommandPolicy.parsePull("pas du json"))
    }

    @Test fun expiredCommandIsNeverExecuted() {
        // Relevée avec 10 min restantes, téléphone resté 11 min sans traiter : échue.
        assertTrue(CommandPolicy.isExpired(10 * min, fetchedElapsedMs = 1_000, nowElapsedMs = 1_000 + 11 * min))
        assertFalse(CommandPolicy.isExpired(10 * min, fetchedElapsedMs = 1_000, nowElapsedMs = 1_000 + 9 * min))
        // Déjà échue à la relève (repli sans RPC) : jamais exécutée.
        assertTrue(CommandPolicy.isExpired(0, 5_000, 5_000))
        // Limite exacte : échue.
        assertTrue(CommandPolicy.isExpired(10 * min, 0, 10 * min))
        // Temps écoulé incohérent (compteur reparti de zéro) : on ne rallonge jamais.
        assertEquals(10 * min, CommandPolicy.remainingNow(10 * min, fetchedElapsedMs = 50_000, nowElapsedMs = 10_000))
    }

    @Test fun legacyRowsUseExpiresAtAndFailClosedOnUnreadableDates() {
        val now = java.time.Instant.parse("2026-12-01T10:00:00Z").toEpochMilli()
        val body = """[
          {"id":"a","type":"pause","payload":{},"expires_at":"2026-12-01T10:30:00+00:00"},
          {"id":"b","type":"ring","payload":{},"expires_at":"2026-12-01T09:00:00Z"},
          {"id":"c","type":"ring","payload":{},"expires_at":"hier"},
          {"id":"d","type":"lock_now","payload":{},"expires_at":"2026-12-01T11:00:00.123456+01:00"}
        ]"""
        val cmds = CommandPolicy.parseLegacy(body, now)
        assertEquals(listOf(30 * min, 0L, 0L, 123L), cmds.map { it.remainingMs })
    }

    @Test fun timedPauseLastsOnlyWhatIsLeftOfIt() {
        val p15 = JSONObject().put("duration_minutes", 15)
        // Reçue tout de suite : 15 minutes.
        assertEquals(15 * min, CommandPolicy.pauseDurationMs(p15, remainingMs = 15 * min))
        // Reçue 10 minutes après l'envoi : il reste 5 minutes de pause.
        assertEquals(5 * min, CommandPolicy.pauseDurationMs(p15, remainingMs = 5 * min))
        // Sans durée : jusqu'à reprise.
        assertNull(CommandPolicy.pauseDurationMs(JSONObject(), remainingMs = 120 * min))
        // Durée invalide : traitée comme « jusqu'à reprise » (le serveur la refuse déjà).
        assertNull(CommandPolicy.pauseDurationMs(JSONObject().put("duration_minutes", 0), 10 * min))
        assertNull(CommandPolicy.pauseDurationMs(JSONObject().put("duration_minutes", 5000), 10 * min))
        assertNull(CommandPolicy.pauseDurationMs(JSONObject().put("duration_minutes", "abc"), 10 * min))
    }

    @Test fun messageIsTrimmedAndBounded() {
        assertEquals("À table !", CommandPolicy.messageOf(JSONObject().put("message", "  À table !  ")))
        assertNull(CommandPolicy.messageOf(JSONObject().put("message", "   ")))
        assertNull(CommandPolicy.messageOf(JSONObject()))
        assertEquals(500, CommandPolicy.messageOf(JSONObject().put("message", "a".repeat(900)))!!.length)
    }

    @Test fun lockTellsTheParentWhatReallyHappened() {
        assertEquals(Outcome.done("screen_locked"), CommandPolicy.lockOutcome(screenLocked = true, canShowPauseScreen = false, serviceRunning = false))
        // Sans administrateur de l'appareil : simple pause, et le parent le sait.
        val fallback = CommandPolicy.lockOutcome(screenLocked = false, canShowPauseScreen = true, serviceRunning = true)
        assertEquals(Outcome.done("paused_no_device_admin"), fallback)
        assertTrue(CommandPolicy.appliesPause(fallback))
        assertFalse(CommandPolicy.appliesPause(Outcome.done("screen_locked")))
        // Ni verrouillage ni écran de pause possible : échec, rien n'est mis en pause.
        val failed = CommandPolicy.lockOutcome(screenLocked = false, canShowPauseScreen = false, serviceRunning = true)
        assertEquals(Outcome.failed("overlay_permission_missing"), failed)
        assertFalse(CommandPolicy.appliesPause(failed))
    }

    @Test fun lockWithSupervisionStoppedPosesNothing() {
        // S11 — sans administrateur et service arrêté : « Verrouiller » ne devient PAS
        // une pause sans fin découverte des heures plus tard ; rien n'est posé.
        val stopped = CommandPolicy.lockOutcome(screenLocked = false, canShowPauseScreen = true, serviceRunning = false)
        assertEquals(Outcome.failed("lock_supervision_stopped"), stopped)
        assertFalse(CommandPolicy.appliesPause(stopped))
        // Service arrêté ET superposition absente : le service arrêté est la raison donnée.
        assertEquals(Outcome.failed("lock_supervision_stopped"), CommandPolicy.lockOutcome(false, canShowPauseScreen = false, serviceRunning = false))
        // Écran réellement verrouillé : réussite même service arrêté.
        assertEquals(Outcome.done("screen_locked"), CommandPolicy.lockOutcome(true, canShowPauseScreen = true, serviceRunning = false))
    }

    @Test fun lockWaitsForTheEndOfAPhoneCallButNotForever() {
        // Appel téléphonique (112 compris), appel entrant, filtrage : le verrouillage
        // attend la fin de l'appel tant qu'il reste du temps (jamais l'écran d'appel éteint).
        for (mode in listOf(RingPolicy.MODE_IN_CALL, RingPolicy.MODE_RINGTONE, RingPolicy.MODE_CALL_SCREENING, RingPolicy.MODE_CALL_REDIRECT)) {
            assertEquals(CommandPolicy.LockCall.DEFER, CommandPolicy.lockCallDecision(mode, remainingMs = 10 * min, serviceRunning = true, canLock = true))
            // Tour 3, T4 — plus le temps d'attendre : échec rapporté, pas d'attente sans fin.
            assertEquals(CommandPolicy.LockCall.FAIL, CommandPolicy.lockCallDecision(mode, remainingMs = 29_999, serviceRunning = true, canLock = true))
            // Repli (service arrêté) : la relève suivante serait dans ~15 min → échec tout de suite.
            assertEquals(CommandPolicy.LockCall.FAIL, CommandPolicy.lockCallDecision(mode, remainingMs = 10 * min, serviceRunning = false, canLock = true))
            // Repli SANS administrateur : rien ne pourra être posé, appel ou non → la vraie raison.
            assertEquals(CommandPolicy.LockCall.NOTHING_POSSIBLE, CommandPolicy.lockCallDecision(mode, 10 * min, serviceRunning = false, canLock = false))
        }
        assertEquals(CommandPolicy.LockCall.DEFER, CommandPolicy.lockCallDecision(RingPolicy.MODE_IN_CALL, CommandPolicy.LOCK_CALL_MIN_REMAINING_MS, true, true))
        // Appel VoIP (jeu, messagerie) ou aucun appel : on verrouille, même service arrêté.
        assertEquals(CommandPolicy.LockCall.PROCEED, CommandPolicy.lockCallDecision(RingPolicy.MODE_IN_COMMUNICATION, 10 * min, true, true))
        assertEquals(CommandPolicy.LockCall.PROCEED, CommandPolicy.lockCallDecision(RingPolicy.MODE_COMMUNICATION_REDIRECT, 0, false, true))
        assertEquals(CommandPolicy.LockCall.PROCEED, CommandPolicy.lockCallDecision(RingPolicy.MODE_NORMAL, 0, false, true))
        // Hors appel, sans administrateur et service arrêté : lockOutcome donne lock_supervision_stopped.
        assertEquals(CommandPolicy.LockCall.NOTHING_POSSIBLE, CommandPolicy.lockCallDecision(RingPolicy.MODE_NORMAL, 10 * min, false, false))
        assertEquals("lock_in_call", CommandPolicy.LOCK_IN_CALL)
    }

    @Test fun pauseOutcome() {
        assertEquals(Outcome.done("paused"), CommandPolicy.pauseOutcome(canShowPauseScreen = true, serviceRunning = true))
        assertEquals(Outcome.done("paused_supervision_stopped"), CommandPolicy.pauseOutcome(true, serviceRunning = false))
        assertEquals(Outcome.failed("overlay_permission_missing"), CommandPolicy.pauseOutcome(false, true))
        assertTrue(CommandPolicy.appliesPause(CommandPolicy.pauseOutcome(true, false)))
    }

    @Test fun locateExplainsWhyNothingWasSent() {
        assertEquals(Outcome.done("position_sent"), CommandPolicy.locateOutcome(CheckInResult.SENT, true, true))
        assertEquals(Outcome.failed("location_sharing_off"), CommandPolicy.locateOutcome(CheckInResult.SHARING_OFF, true, true))
        assertEquals(Outcome.failed("location_permission_denied"), CommandPolicy.locateOutcome(CheckInResult.NO_PERMISSION, true, true))
        assertEquals(Outcome.failed("location_unavailable"), CommandPolicy.locateOutcome(CheckInResult.NO_FIX, true, true))
        assertEquals(Outcome.failed("location_unavailable"), CommandPolicy.locateOutcome(null, true, true))
        assertEquals(Outcome.failed("position_upload_failed"), CommandPolicy.locateOutcome(CheckInResult.UPLOAD_FAILED, true, true))
        // Invariant : jamais de position sans notification de supervision visible.
        assertEquals(Outcome.failed("supervision_stopped"), CommandPolicy.locateOutcome(CheckInResult.SUPERVISION_NOT_VISIBLE, serviceRunning = false, notificationsAllowed = true))
        assertEquals(Outcome.failed("supervision_not_visible"), CommandPolicy.locateOutcome(CheckInResult.SUPERVISION_NOT_VISIBLE, true, notificationsAllowed = false))
        // Notification en cours de (ré)affichage : on réessaie jusqu'à la date limite.
        assertNull(CommandPolicy.locateOutcome(CheckInResult.SUPERVISION_NOT_VISIBLE, serviceRunning = true, notificationsAllowed = true))
        // S5 — position « pendant l'utilisation » seulement, service relancé sans accès
        // à la position : l'enfant doit ouvrir l'application.
        assertEquals(Outcome.failed("location_needs_app_open"), CommandPolicy.locateOutcome(CheckInResult.NEEDS_APP_OPEN, true, true))
        assertEquals(Outcome.failed("location_needs_app_open"), CommandPolicy.locateOutcome(CheckInResult.NEEDS_APP_OPEN, serviceRunning = false, notificationsAllowed = false))
    }

    @Test fun reportErrorsAreClassified() {
        val keep = CommandPolicy.ReportAction.KEEP
        val drop = CommandPolicy.ReportAction.DROP
        val legacy = CommandPolicy.ReportAction.LEGACY
        // Garde-fou serveur « déjà clôturée » / « pas encore expirée » : SQLSTATE 55000,
        // renvoyé en HTTP 500 par PostgREST → retiré AVANT la règle « 5xx = transitoire ».
        assertEquals(drop, CommandPolicy.reportAction("http_500:55000"))
        assertEquals(drop, CommandPolicy.reportAction("http_400:55000"))
        // Interdit (autre appareil, statut interdit) : définitif.
        assertEquals(drop, CommandPolicy.reportAction("http_403:42501"))
        assertEquals(drop, CommandPolicy.reportAction("http_400:P0001"))
        assertEquals(drop, CommandPolicy.reportAction("http_409:23505"))
        assertEquals(drop, CommandPolicy.reportAction("http_400"))
        // Ancien serveur (avant 0034) : colonne result_code inconnue, valeur « failed » inconnue.
        assertEquals(legacy, CommandPolicy.reportAction("http_400:PGRST204"))
        assertEquals(legacy, CommandPolicy.reportAction("http_400:22P02"))
        // Transitoire : on garde le compte rendu pour plus tard.
        assertEquals(keep, CommandPolicy.reportAction("http_0"))
        assertEquals(keep, CommandPolicy.reportAction("http_500"))
        assertEquals(keep, CommandPolicy.reportAction("http_503"))
        assertEquals(keep, CommandPolicy.reportAction("http_500:XX000"))
        assertEquals(keep, CommandPolicy.reportAction("http_401"))
        assertEquals(keep, CommandPolicy.reportAction("http_408"))
        assertEquals(keep, CommandPolicy.reportAction("http_429"))
        assertEquals(keep, CommandPolicy.reportAction("refresh_network_error"))
        assertEquals(keep, CommandPolicy.reportAction("session_lost"))
        assertEquals(keep, CommandPolicy.reportAction("not_enrolled"))
        assertEquals(keep, CommandPolicy.reportAction(""))
    }

    @Test fun pullFallsBackToTheOldReadOnlyWhenTheRpcIsMissing() {
        assertTrue(CommandPolicy.pullFallsBackToLegacy("http_404"))
        assertTrue(CommandPolicy.pullFallsBackToLegacy("http_404:PGRST202"))
        assertFalse(CommandPolicy.pullFallsBackToLegacy("http_403:42501"))
        assertFalse(CommandPolicy.pullFallsBackToLegacy("http_400:PGRST202"))
        assertFalse(CommandPolicy.pullFallsBackToLegacy("http_0"))
        assertFalse(CommandPolicy.pullFallsBackToLegacy("http_4040"))
        assertFalse(CommandPolicy.pullFallsBackToLegacy("refresh_http_404"))
    }

    @Test fun ledgerReportsAreResentEvenWhenTheCommandIsNoLongerPulled() {
        // S9 — exécutée, compte rendu perdu, puis marquée « expirée » par le serveur :
        // la relève ne la renvoie plus, son compte rendu part quand même.
        var json: String? = null
        json = CommandPolicy.ledgerPut(json, "c1", Outcome.done("ringing"))
        json = CommandPolicy.ledgerPut(json, "c2", Outcome.failed("location_sharing_off"))
        json = CommandPolicy.ledgerPut(json, "c3", Outcome.done("paused"))
        assertEquals(
            listOf("c1" to Outcome.done("ringing"), "c3" to Outcome.done("paused")),
            CommandPolicy.ledgerLeftovers(json, pulledIds = setOf("c2"), max = 8),
        )
        // Borné, les plus anciennes d'abord.
        assertEquals(listOf("c1", "c2"), CommandPolicy.ledgerLeftovers(json, emptySet(), max = 2).map { it.first })
        assertEquals(emptyList<Pair<String, Outcome>>(), CommandPolicy.ledgerLeftovers(null, emptySet()))
        assertEquals(emptyList<Pair<String, Outcome>>(), CommandPolicy.ledgerLeftovers("pas du json", emptySet()))
        assertTrue(CommandPolicy.LEDGER_RESEND_MAX in 1..CommandPolicy.LEDGER_MAX)
    }

    @Test fun ledgerAfterReportOfAStillPulledCommand() {
        var json: String? = CommandPolicy.ledgerPut(null, "c1", Outcome.done("ringing"))
        json = CommandPolicy.ledgerPut(json, "c2", Outcome.done("paused"))
        // Reçu : retiré.
        assertNull(CommandPolicy.ledgerGet(CommandPolicy.ledgerAfterReport(json, "c1", CommandPolicy.Delivery.SENT), "c1"))
        // Panne passagère : gardé tel quel, renvoyé plus tard.
        assertEquals(json, CommandPolicy.ledgerAfterReport(json, "c1", CommandPolicy.Delivery.RETRY_LATER))
        assertFalse(CommandPolicy.ledgerRefused(json, "c1"))
        // Refus définitif alors que la commande est ENCORE relevée : l'entrée reste
        // (la commande n'est jamais réexécutée : pas de deuxième sonnerie) mais n'est
        // plus renvoyée.
        json = CommandPolicy.ledgerAfterReport(json, "c1", CommandPolicy.Delivery.REFUSED)
        assertTrue(CommandPolicy.ledgerRefused(json, "c1"))
        assertEquals(Outcome.done("ringing"), CommandPolicy.ledgerGet(json, "c1"))
        assertFalse(CommandPolicy.ledgerRefused(json, "c2"))
        assertFalse(CommandPolicy.ledgerRefused(json, "inconnue"))
        // Jamais renvoyée comme « restée en route ».
        assertEquals(listOf("c2"), CommandPolicy.ledgerLeftovers(json, emptySet()).map { it.first })
        // Oubliée dès qu'elle quitte la relève (close côté serveur) ; gardée sinon.
        assertTrue(CommandPolicy.ledgerRefused(CommandPolicy.ledgerForgetRefused(json, setOf("c1")), "c1"))
        val forgotten = CommandPolicy.ledgerForgetRefused(json, emptySet())
        assertNull(CommandPolicy.ledgerGet(forgotten, "c1"))
        assertEquals(Outcome.done("paused"), CommandPolicy.ledgerGet(forgotten, "c2"))
        // Remplacer l'entrée efface la marque.
        assertFalse(CommandPolicy.ledgerRefused(CommandPolicy.ledgerPut(json, "c1", Outcome.done("ringing")), "c1"))
    }

    @Test fun resultCodesFitTheServerFormat() {
        // commands.result_code : ^[a-z][a-z0-9_]{0,63}$ (migration 0034).
        val re = Regex("^[a-z][a-z0-9_]{0,63}$")
        val codes = listOf(
            CommandPolicy.PAUSED, CommandPolicy.PAUSED_SUPERVISION_STOPPED, CommandPolicy.RESUMED,
            CommandPolicy.SCREEN_LOCKED, CommandPolicy.PAUSED_NO_DEVICE_ADMIN, CommandPolicy.OVERLAY_PERMISSION_MISSING,
            CommandPolicy.RINGING, CommandPolicy.RING_BLOCKED_DND, CommandPolicy.RING_FAILED,
            CommandPolicy.MESSAGE_SHOWN, CommandPolicy.NOTIFICATIONS_OFF, CommandPolicy.POSITION_SENT,
            CommandPolicy.LOCATION_SHARING_OFF, CommandPolicy.LOCATION_PERMISSION_DENIED,
            CommandPolicy.LOCATION_UNAVAILABLE, CommandPolicy.POSITION_UPLOAD_FAILED,
            CommandPolicy.SUPERVISION_NOT_VISIBLE, CommandPolicy.SUPERVISION_STOPPED,
            CommandPolicy.EXPIRED_ON_DEVICE, CommandPolicy.UNSUPPORTED_COMMAND,
            // LOT 13d, tour 1 de revue.
            CommandPolicy.LOCATION_NEEDS_APP_OPEN, CommandPolicy.LOCK_SUPERVISION_STOPPED,
            CommandPolicy.RING_IN_CALL, CommandPolicy.RING_SUPERVISION_STOPPED,
            // Tour 3.
            CommandPolicy.LOCK_IN_CALL,
        )
        assertEquals(
            listOf("location_needs_app_open", "lock_supervision_stopped", "ring_in_call", "ring_supervision_stopped", "lock_in_call"),
            codes.takeLast(5),
        )
        // Le serveur accepte expired → acked/failed seulement avec un code qui ne
        // commence pas par « expired » (compte rendu tardif) : aucun code d'exécution ne le fait.
        codes.filter { it != CommandPolicy.EXPIRED_ON_DEVICE }.forEach { assertFalse(it, it.startsWith("expired")) }
        codes.forEach { assertTrue(it, re.matches(it)) }
        assertEquals(codes.size, codes.toSet().size)
        assertEquals(Outcome("expired", "expired_on_device"), Outcome.expired())
    }

    @Test fun legacyServerOnlyAcceptsAcked() {
        assertEquals("acked", CommandPolicy.legacyStatus(Outcome.done("paused")))
        assertEquals("acked", CommandPolicy.legacyStatus(Outcome.failed("location_sharing_off")))
        assertNull(CommandPolicy.legacyStatus(Outcome.expired()))
    }

    @Test fun ledgerRemembersExecutedCommandsUntilTheReportIsSent() {
        var json: String? = null
        assertNull(CommandPolicy.ledgerGet(json, "c1"))
        json = CommandPolicy.ledgerPut(json, "c1", Outcome.done("ringing"))
        json = CommandPolicy.ledgerPut(json, "c2", Outcome.failed("location_sharing_off"))
        // Relève suivante : la sonnerie n'est pas rejouée, son compte rendu est renvoyé.
        assertEquals(Outcome.done("ringing"), CommandPolicy.ledgerGet(json, "c1"))
        assertEquals(Outcome.failed("location_sharing_off"), CommandPolicy.ledgerGet(json, "c2"))
        json = CommandPolicy.ledgerRemove(json, "c1")
        assertNull(CommandPolicy.ledgerGet(json, "c1"))
        assertEquals(Outcome.failed("location_sharing_off"), CommandPolicy.ledgerGet(json, "c2"))
        // Stockage illisible : mémoire vide, jamais d'exception.
        assertNull(CommandPolicy.ledgerGet("pas du json", "c1"))
        assertEquals(Outcome.done("paused"), CommandPolicy.ledgerGet(CommandPolicy.ledgerPut("pas du json", "c3", Outcome.done("paused")), "c3"))
    }

    @Test fun ledgerIsCapped() {
        var json: String? = null
        for (i in 1..40) json = CommandPolicy.ledgerPut(json, "c$i", Outcome.done("paused"))
        assertNull(CommandPolicy.ledgerGet(json, "c8"))          // les plus anciennes sortent
        assertEquals(Outcome.done("paused"), CommandPolicy.ledgerGet(json, "c9"))
        assertEquals(Outcome.done("paused"), CommandPolicy.ledgerGet(json, "c40"))
        // Remplacer une entrée ne crée pas de doublon.
        json = CommandPolicy.ledgerPut(json, "c40", Outcome.failed("ring_failed"))
        assertEquals(Outcome.failed("ring_failed"), CommandPolicy.ledgerGet(json, "c40"))
        assertEquals(Outcome.done("paused"), CommandPolicy.ledgerGet(json, "c9"))
    }
}
