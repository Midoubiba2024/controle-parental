package fr.controleparental.child.location

import fr.controleparental.child.location.SosDelivery.Advice
import fr.controleparental.child.location.SosDelivery.Read
import fr.controleparental.child.location.SosDelivery.Snapshot
import fr.controleparental.child.location.SosDelivery.Stage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 14 : l'appli n'affiche que ce que le serveur atteste, et conseille d'appeler à temps. */
class SosDeliveryTest {

    private fun snap(
        status: String = "active", notified: Boolean = false, seen: Boolean = false,
        acked: Boolean = false, ended: Boolean = false, canNotify: Boolean = true, ackShown: Boolean = false,
    ) = Snapshot(status, notified, seen, acked, ended, canNotify, ackShown)

    private val unsent = SosDelivery.ADVISE_UNSENT_AFTER_MS
    private val unseen = SosDelivery.ADVISE_UNSEEN_AFTER_MS
    private val unreadable = SosDelivery.ADVISE_UNREADABLE_AFTER_MS

    // --- Étapes ---------------------------------------------------------------
    @Test fun recordedUntilTheServerConfirmsASend() {
        assertEquals(Stage.RECORDED, SosDelivery.stage(snap()))
        assertEquals(Stage.RECORDED, SosDelivery.view(null, 0, null).stage)
    }

    @Test fun notifiedOnlyWithNotifiedAt() {
        assertEquals(Stage.NOTIFIED, SosDelivery.stage(snap(notified = true)))
    }

    @Test fun seenThenHelpComing() {
        assertEquals(Stage.SEEN, SosDelivery.stage(snap(notified = true, seen = true)))
        assertEquals(Stage.HELP_COMING, SosDelivery.stage(snap(status = "acked", acked = true, seen = true)))
        // Statut « acked » seul (acked_at illisible) : c'est déjà « aide en route ».
        assertEquals(Stage.HELP_COMING, SosDelivery.stage(snap(status = "acked")))
    }

    @Test fun priorityHelpComingOverSeenOverNotified() {
        assertEquals(Stage.HELP_COMING, SosDelivery.stage(snap(notified = true, seen = true, acked = true)))
        assertEquals(Stage.SEEN, SosDelivery.stage(snap(notified = true, seen = true)))
        // Vu sans notification (console déjà ouverte) : « vu » quand même.
        assertEquals(Stage.SEEN, SosDelivery.stage(snap(seen = true)))
        // Aide en route sans « vu » : aide en route.
        assertEquals(Stage.HELP_COMING, SosDelivery.stage(snap(acked = true)))
    }

    @Test fun resolvedWinsOverEverything() {
        assertEquals(Stage.RESOLVED, SosDelivery.stage(snap(status = "resolved", notified = true, seen = true, acked = true)))
        assertEquals(Stage.RESOLVED, SosDelivery.stage(snap(ended = true)))
    }

    // --- Conseil d'appel --------------------------------------------------------
    @Test fun noAdviceWhileWaitingForTheFirstConfirmation() {
        assertEquals(Advice.NONE, SosDelivery.view(snap(), 0, null).advice)
        assertEquals(Advice.NONE, SosDelivery.view(snap(), unsent - 1, null).advice)
        assertFalse(SosDelivery.view(null, unsent - 1, unsent - 1).adviseCall)
    }

    @Test fun adviseCallWhenNotSentAfterTheDelay() {
        val v = SosDelivery.view(snap(), unsent, null)
        assertEquals(Stage.RECORDED, v.stage)
        assertEquals(Advice.NOT_CONFIRMED, v.advice)
        assertTrue(v.adviseCall)
    }

    @Test fun adviseCallImmediatelyWhenNoParentDeviceCanBeNotified() {
        val v = SosDelivery.view(snap(canNotify = false), 0, null)
        assertEquals(Stage.RECORDED, v.stage)
        assertEquals(Advice.NO_PARENT_DEVICE, v.advice)
        // Toujours le même motif après le délai.
        assertEquals(Advice.NO_PARENT_DEVICE, SosDelivery.view(snap(canNotify = false), unsent * 2, null).advice)
    }

    @Test fun notifiedGivesParentsTimeToLookThenAdvisesCall() {
        assertEquals(Advice.NONE, SosDelivery.view(snap(notified = true), unsent, null).advice)
        assertEquals(Advice.NONE, SosDelivery.view(snap(notified = true), unseen - 1, null).advice)
        val v = SosDelivery.view(snap(notified = true), unseen, null)
        assertEquals(Stage.NOTIFIED, v.stage)
        assertEquals(Advice.NOT_CONFIRMED, v.advice)
    }

    @Test fun neverAdviseCallOnceSeenOrHelpComingOrResolved() {
        val late = unseen * 10
        assertEquals(Advice.NONE, SosDelivery.view(snap(seen = true), late, late).advice)
        assertEquals(Advice.NONE, SosDelivery.view(snap(status = "acked", acked = true), late, late).advice)
        assertEquals(Advice.NONE, SosDelivery.view(snap(status = "resolved", ended = true), late, late).advice)
        // Même sans appareil de parent abonné : un parent a VU dans sa console ouverte.
        assertEquals(Advice.NONE, SosDelivery.view(snap(seen = true, canNotify = false), 0, null).advice)
    }

    @Test fun unreadableStateAdvisesCallAfterTheDelay() {
        // Aucune lecture réussie depuis l'appui.
        assertEquals(Advice.NONE, SosDelivery.view(null, unreadable - 1, unreadable - 1).advice)
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(null, unreadable, unreadable).advice)
        // Alerte partie, puis réseau perdu : on n'attend pas les 2 minutes.
        assertEquals(Advice.NONE, SosDelivery.view(snap(notified = true), 60_000, unreadable - 1).advice)
        val v = SosDelivery.view(snap(notified = true), 60_000, unreadable)
        assertEquals(Stage.NOTIFIED, v.stage)          // on garde le dernier fait connu
        assertEquals(Advice.NOT_CONFIRMED, v.advice)
    }

    // --- Choix du SOS à diffuser (SosChoice) -------------------------------------
    @Test fun rowStateMapping() {
        assertEquals(SosChoice.RowState.PRESENT, SosDelivery.rowState(Read.Ok(snap())))
        assertEquals(SosChoice.RowState.PRESENT, SosDelivery.rowState(Read.Ok(snap(status = "acked", acked = true))))
        assertEquals(SosChoice.RowState.ABSENT, SosDelivery.rowState(Read.Ok(snap(status = "resolved"))))
        assertEquals(SosChoice.RowState.ABSENT, SosDelivery.rowState(Read.Absent))
        assertEquals(SosChoice.RowState.ERROR, SosDelivery.rowState(Read.Error))
    }

    // --- Lecture de la réponse du serveur ------------------------------------------
    @Test fun parsesAFreshSos() {
        val r = SosDelivery.parse(
            """{"id":"x","status":"active","started_at":"2026-12-01T10:00:00Z","notified_at":null,"seen_at":null,
               "acked_at":null,"ack_shown_at":null,"ended_at":null,"can_notify":true,"server_time":"2026-12-01T10:00:01Z"}""",
        )
        assertEquals(Read.Ok(snap()), r)
    }

    @Test fun parsesEveryServerFact() {
        val r = SosDelivery.parse(
            """{"status":"acked","notified_at":"2026-12-01T10:00:05Z","seen_at":"2026-12-01T10:00:20Z",
               "acked_at":"2026-12-01T10:00:30Z","ack_shown_at":"2026-12-01T10:00:34Z","ended_at":null,"can_notify":true}""",
        )
        assertEquals(Read.Ok(snap(status = "acked", notified = true, seen = true, acked = true, ackShown = true)), r)
        val closed = SosDelivery.parse("""{"status":"resolved","ended_at":"2026-12-01T10:05:00Z","can_notify":false}""")
        assertEquals(Read.Ok(snap(status = "resolved", ended = true, canNotify = false)), closed)
    }

    @Test fun missingCanNotifyIsNotAPromise() {
        val r = SosDelivery.parse("""{"status":"active"}""") as Read.Ok
        assertFalse(r.snapshot.canNotify)
    }

    @Test fun unknownSosIsAbsentAndGarbageIsAnError() {
        assertEquals(Read.Absent, SosDelivery.parse("""{"error":"not_found"}"""))
        assertEquals(Read.Absent, SosDelivery.parse("""{"error":"forbidden"}"""))
        assertEquals(Read.Error, SosDelivery.parse("""{"error":"autre"}"""))
        assertEquals(Read.Error, SosDelivery.parse(""))
        assertEquals(Read.Error, SosDelivery.parse(null))
        assertEquals(Read.Error, SosDelivery.parse("<html>502</html>"))
        assertEquals(Read.Error, SosDelivery.parse("[]"))
        assertEquals(Read.Error, SosDelivery.parse("""{"status":"inconnu"}"""))
    }
}
