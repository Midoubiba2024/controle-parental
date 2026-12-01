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
        )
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
