package fr.controleparental.child.enforce

import fr.controleparental.child.data.ReportRunner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 17 — commande « Actualiser maintenant » (refresh_report) : compte rendu au parent. */
class RefreshCommandTest {

    @Test fun releveEnvoye() {
        assertEquals(CommandPolicy.Outcome.done(CommandPolicy.REPORT_SENT),
            CommandPolicy.refreshOutcome(ReportRunner.Outcome.SENT, serviceRunning = true, notificationsAllowed = true))
        assertEquals("relevé qui vient de partir réutilisé", CommandPolicy.Outcome.done(CommandPolicy.REPORT_SENT),
            CommandPolicy.refreshOutcome(ReportRunner.Outcome.REUSED, serviceRunning = true, notificationsAllowed = true))
    }

    @Test fun echecDEnvoi() {
        assertEquals(CommandPolicy.Outcome.failed(CommandPolicy.REPORT_FAILED),
            CommandPolicy.refreshOutcome(ReportRunner.Outcome.FAILED, serviceRunning = true, notificationsAllowed = true))
    }

    @Test fun jamaisDeCollecteSansSupervisionVisible() {
        assertEquals(CommandPolicy.Outcome.failed(CommandPolicy.SUPERVISION_STOPPED),
            CommandPolicy.refreshOutcome(ReportRunner.Outcome.NOT_VISIBLE, serviceRunning = false, notificationsAllowed = true))
        assertEquals(CommandPolicy.Outcome.failed(CommandPolicy.SUPERVISION_NOT_VISIBLE),
            CommandPolicy.refreshOutcome(ReportRunner.Outcome.NOT_VISIBLE, serviceRunning = true, notificationsAllowed = false))
        assertNull("notification sur le point de réapparaître : rejouée à la relève suivante",
            CommandPolicy.refreshOutcome(ReportRunner.Outcome.NOT_VISIBLE, serviceRunning = true, notificationsAllowed = true))
        assertNull(CommandPolicy.refreshOutcome(ReportRunner.Outcome.NOT_ENROLLED, serviceRunning = true, notificationsAllowed = true))
    }

    @Test fun codesAuFormatDuServeur() {
        // commands_result_code_format (0034) : ^[a-z][a-z0-9_]{0,63}$
        for (c in listOf(CommandPolicy.REPORT_SENT, CommandPolicy.REPORT_FAILED)) {
            assertTrue(c, Regex("^[a-z][a-z0-9_]{0,63}$").matches(c))
        }
    }
}
