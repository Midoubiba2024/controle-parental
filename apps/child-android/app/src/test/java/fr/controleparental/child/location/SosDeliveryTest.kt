package fr.controleparental.child.location

import fr.controleparental.child.location.SosDelivery.Advice
import fr.controleparental.child.location.SosDelivery.Read
import fr.controleparental.child.location.SosDelivery.Snapshot
import fr.controleparental.child.location.SosDelivery.Stage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 14 : l'appli n'affiche que ce que le serveur atteste, et conseille d'appeler à temps. */
class SosDeliveryTest {

    private fun snap(
        status: String = "active", notified: Boolean = false, seen: Boolean = false,
        acked: Boolean = false, ended: Boolean = false, canNotify: Boolean? = true, ackShown: Boolean = false,
        ageMs: Long? = null,
    ) = Snapshot(status, notified, seen, acked, ended, canNotify, ackShown, ageMs)

    private val unsent = SosDelivery.ADVISE_UNSENT_AFTER_MS
    private val unseen = SosDelivery.ADVISE_UNSEEN_AFTER_MS
    private val unreadable = SosDelivery.ADVISE_UNREADABLE_AFTER_MS

    // --- Étapes ---------------------------------------------------------------
    @Test fun recordedUntilTheServerConfirmsASend() {
        assertEquals(Stage.RECORDED, SosDelivery.stage(snap()))
    }

    @Test fun neverSayRecordedWithoutASuccessfulRead() {
        // Aucune lecture réussie (envoi en cours, réseau coupé, écran rouvert) : « on vérifie ».
        assertEquals(Stage.UNCONFIRMED, SosDelivery.view(null, 0, null).stage)
        assertEquals(Stage.UNCONFIRMED, SosDelivery.view(null, null, null).stage)
        // Pas encore confirmé au bout du délai : conseil d'appel.
        assertEquals(Advice.NONE, SosDelivery.view(null, unsent - 1, null).advice)
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(null, unsent, null).advice)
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
        assertEquals(Read.Ok(snap(ageMs = 1_000)), r)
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

    @Test fun missingCanNotifyIsUnknownNotAPromiseNorAnAlarm() {
        val r = SosDelivery.parse("""{"status":"active"}""") as Read.Ok
        assertNull(r.snapshot.canNotify)
        // Inconnu (serveur ancien) : ni « envoi en cours », ni « aucun appareil » — le délai décide.
        assertEquals(Advice.NONE, SosDelivery.view(r.snapshot, 0, null).advice)
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(r.snapshot, unsent, null).advice)
    }

    @Test fun serverAgeIsUsedWhenTheLocalClockIsUnknown() {
        val r = SosDelivery.parse(
            """{"status":"active","started_at":"2026-12-01T10:00:00.123456+00:00","notified_at":"2026-12-01T10:00:02+00:00",
               "can_notify":true,"server_time":"2026-12-01T10:03:00.123456+00:00"}""",
        ) as Read.Ok
        assertEquals(180_000L, r.snapshot.ageMs)
        // Après un redémarrage (temps local inconnu) : l'âge serveur déclenche le conseil.
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(r.snapshot, null, null).advice)
        // Le plus grand des deux compte.
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(r.snapshot.copy(ageMs = 1_000), unseen, null).advice)
        // Horodatage illisible : âge inconnu, jamais une erreur de lecture.
        val odd = SosDelivery.parse("""{"status":"active","started_at":"hier","server_time":"maintenant"}""") as Read.Ok
        assertNull(odd.snapshot.ageMs)
    }

    @Test fun adviceStaysOnceShownUntilAParentHasSeen() {
        val advised = SosDelivery.view(snap(), unsent, null)
        assertEquals(Advice.NOT_CONFIRMED, advised.advice)
        // L'alerte part juste après : le conseil ne disparaît pas pendant que l'enfant vise.
        val later = SosDelivery.view(snap(notified = true), unsent + 5_000, null, previous = advised)
        assertEquals(Stage.NOTIFIED, later.stage)
        assertEquals(Advice.NOT_CONFIRMED, later.advice)
        // Réseau revenu : toujours affiché.
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(snap(notified = true), 60_000, null, previous = later).advice)
        // « Aucun appareil », puis l'alerte part (reprise côté serveur) : le conseil reste,
        // mais sous sa forme générale (« aucun appareil » serait devenu faux).
        val noDevice = SosDelivery.view(snap(canNotify = false), 0, null)
        assertEquals(Advice.NO_PARENT_DEVICE, noDevice.advice)
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(snap(notified = true), 10_000, null, previous = noDevice).advice)
        // Un parent a vu : le conseil disparaît.
        assertEquals(Advice.NONE, SosDelivery.view(snap(notified = true, seen = true), 60_000, null, previous = later).advice)
    }

    @Test fun followedUpToTwoHoursUnlessClosed() {
        // Âge inconnu (serveur ancien, après un redémarrage) : pas de suivi sans fin.
        assertFalse(SosDelivery.followable(snap(ageMs = null)))
        assertTrue(SosDelivery.followable(snap(ageMs = null), localAgeMs = 60_000))
        assertFalse(SosDelivery.followable(snap(ageMs = null), localAgeMs = SosDelivery.FOLLOW_MAX_MS + 1))
        assertTrue(SosDelivery.followable(snap(ageMs = SosDelivery.FOLLOW_MAX_MS)))
        assertFalse(SosDelivery.followable(snap(ageMs = SosDelivery.FOLLOW_MAX_MS + 1)))
        assertFalse(SosDelivery.followable(snap(status = "resolved")))
        // « Aide en route » à la 20e minute : toujours suivi (au-delà de la diffusion de 15 min).
        assertTrue(SosDelivery.followable(snap(status = "acked", acked = true, ageMs = 20 * 60_000L)))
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

    // --- RPC absente (serveur pas encore à jour) : préfixe de statut http_404 ----------
    @Test fun missingRpcIsRecognisedByTheStatusPrefixInBothFormats() {
        // Format de ce lot, et format http_<statut>:<code> du LOT 13d (PostgrestErrors).
        assertTrue(SosDelivery.rpcMissing("http_404"))
        assertTrue(SosDelivery.rpcMissing("http_404:PGRST202"))
    }

    @Test fun otherErrorsAreNotAMissingRpc() {
        assertFalse(SosDelivery.rpcMissing("http_0"))
        assertFalse(SosDelivery.rpcMissing("http_401"))
        assertFalse(SosDelivery.rpcMissing("http_403:42501"))
        assertFalse(SosDelivery.rpcMissing("http_400:PGRST204"))
        assertFalse(SosDelivery.rpcMissing("http_500"))
        assertFalse(SosDelivery.rpcMissing("http_4040"))
        assertFalse(SosDelivery.rpcMissing("not_enrolled"))
        assertFalse(SosDelivery.rpcMissing("session_lost"))
        assertFalse(SosDelivery.rpcMissing(""))
    }

    @Test fun tokenErrorsAreNeverAMissingRpc() {
        // SupabaseClient.rpc préfixe les erreurs de JETON : `auth_<code>` quand le jeton
        // n'a pu être obtenu avant l'appel (un 404 non JSON d'un portail captif pendant le
        // rafraîchissement donne `auth_http_404`), `refresh_<code>` après un 401 de la RPC.
        // Seule la réponse HTTP de la RPC elle-même peut dire « RPC absente ».
        assertFalse(SosDelivery.rpcMissing("auth_http_404"))
        assertFalse(SosDelivery.rpcMissing("auth_not_enrolled"))
        assertFalse(SosDelivery.rpcMissing("auth_session_lost"))
        assertFalse(SosDelivery.rpcMissing("auth_network_error"))
        assertFalse(SosDelivery.rpcMissing("refresh_http_404"))
    }
}
