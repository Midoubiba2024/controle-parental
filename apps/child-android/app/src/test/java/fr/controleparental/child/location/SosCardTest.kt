package fr.controleparental.child.location

import fr.controleparental.child.location.SosCard.NoPhone
import fr.controleparental.child.location.SosDelivery.Advice
import fr.controleparental.child.location.SosDelivery.Read
import fr.controleparental.child.location.SosDelivery.Snapshot
import fr.controleparental.child.location.SosDelivery.Stage
import fr.controleparental.child.location.SosDelivery.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 14 (revue) : carte SOS de l'écran « Mes données » — décisions pures. */
class SosCardTest {

    private fun ok(acked: Boolean = false) =
        Read.Ok(Snapshot(if (acked) "acked" else "active", notified = true, seen = acked, acked = acked, ended = false, canNotify = true))

    // --- P12 (a) : l'échec reste lié au SOS TENTÉ ------------------------------------
    @Test fun failureIsTiedToTheAttemptedSos() {
        assertEquals("sos-2", SosCard.failedAfterAttempt(ok = false, attemptedId = "sos-2"))
        assertNull(SosCard.failedAfterAttempt(ok = true, attemptedId = "sos-2"))
    }

    @Test fun refusedSosIsNotErasedByTheOldSosState() {
        // Refus 4xx du SOS 2 : l'écran suit de nouveau le SOS 1 (« Aide en route ») ;
        // l'échec du SOS 2 reste affiché.
        assertEquals("sos-2", SosCard.failedAfterRead("sos-2", readId = "sos-1", read = ok(acked = true)))
        assertEquals("sos-2", SosCard.failedAfterRead("sos-2", readId = "sos-1", read = Read.Absent))
        assertEquals("sos-2", SosCard.failedAfterRead("sos-2", readId = "sos-1", read = Read.Error))
    }

    @Test fun failureIsRemovedOnlyWhenTheServerKnowsTheAttemptedSos() {
        // Envoi arrivé en retard (réponse perdue) : le serveur connaît le SOS tenté.
        assertNull(SosCard.failedAfterRead("sos-2", readId = "sos-2", read = ok()))
        assertEquals("sos-2", SosCard.failedAfterRead("sos-2", readId = "sos-2", read = Read.Absent))
        assertEquals("sos-2", SosCard.failedAfterRead("sos-2", readId = "sos-2", read = Read.Error))
        // Aucun échec affiché : rien à retirer.
        assertNull(SosCard.failedAfterRead(null, readId = "sos-1", read = ok()))
    }

    // --- P12 (a bis) : refus CERTAIN mémorisé hors de l'écran ---------------------------
    private val now = 1_800_000_000_000L
    private val max = SosDelivery.FOLLOW_MAX_MS

    @Test fun onlyACertainRefusalIsRemembered() {
        // Réponse 4xx reçue : le SOS n'existe pas côté serveur (format de ce lot et du LOT 13d).
        assertTrue(SosCard.certainRefusal("http_400"))
        assertTrue(SosCard.certainRefusal("http_401"))
        assertTrue(SosCard.certainRefusal("http_403:42501"))
        // Réseau, serveur, session : incertain (le SOS est peut-être créé), rien de mémorisé.
        assertFalse(SosCard.certainRefusal("http_0"))
        assertFalse(SosCard.certainRefusal("http_500"))
        assertFalse(SosCard.certainRefusal("http_503"))
        assertFalse(SosCard.certainRefusal("refresh_http_400"))
        assertFalse(SosCard.certainRefusal("not_enrolled"))
        assertFalse(SosCard.certainRefusal("session_lost"))
    }

    @Test fun rememberedRefusalIsShownAgainWhenTheScreenRestarts() {
        // Processus mort ou écran rouvert : plus rien de gardé à la rotation ; le refus
        // mémorisé du SOS tenté est relu.
        assertEquals("sos-2", SosCard.failureAtStart(saved = null, persisted = mapOf("sos-2" to now - 60_000), nowWallMs = now))
        // Le plus récent s'il y en a plusieurs.
        assertEquals(
            "sos-3",
            SosCard.failureAtStart(saved = null, persisted = mapOf("sos-2" to now - 60_000, "sos-3" to now - 1_000), nowWallMs = now),
        )
        // Rien de mémorisé : rien d'affiché.
        assertNull(SosCard.failureAtStart(saved = null, persisted = emptyMap(), nowWallMs = now))
    }

    @Test fun failureKeptAtRotationWins() {
        assertEquals("sos-4", SosCard.failureAtStart(saved = "sos-4", persisted = mapOf("sos-2" to now), nowWallMs = now))
    }

    @Test fun rememberedRefusalExpiresAfterTheFollowDuration() {
        assertEquals("sos-2", SosCard.failureAtStart(saved = null, persisted = mapOf("sos-2" to now - max), nowWallMs = now))
        assertNull(SosCard.failureAtStart(saved = null, persisted = mapOf("sos-2" to now - max - 1), nowWallMs = now))
        // Heure du téléphone changée : borné aussi vers le futur.
        assertNull(SosCard.failureAtStart(saved = null, persisted = mapOf("sos-2" to now + max + 1), nowWallMs = now))
    }

    @Test fun rememberedRefusalIsErasedOnlyByASuccessfulReadOfThisSos() {
        val persisted = mapOf("sos-2" to now - 60_000)
        // Lecture réussie de CE SOS (le serveur le connaît) : effacé.
        assertEquals(emptyMap<String, Long>(), SosCard.failuresAfterRead(persisted, readId = "sos-2", read = ok()))
        // Lecture d'un AUTRE SOS (l'ancien, suivi de nouveau) : ignorée.
        assertEquals(persisted, SosCard.failuresAfterRead(persisted, readId = "sos-1", read = ok(acked = true)))
        // Absence ou erreur de lecture : rien n'est effacé.
        assertEquals(persisted, SosCard.failuresAfterRead(persisted, readId = "sos-2", read = Read.Absent))
        assertEquals(persisted, SosCard.failuresAfterRead(persisted, readId = "sos-2", read = Read.Error))
    }

    // --- P12 (b) : le conseil d'appel survit à la recréation de l'écran -----------------
    @Test fun callAdviceIsRestoredForTheSameSosAfterRecreation() {
        val restored = SosCard.restoredView("sos-1", advisedId = "sos-1")
        assertEquals(Advice.NOT_CONFIRMED, restored?.advice)
        // Avant toute lecture, le conseil (et ses boutons) reste affiché.
        val first = SosDelivery.view(null, null, null, previous = restored)
        assertEquals(Stage.UNCONFIRMED, first.stage)
        assertEquals(Advice.NOT_CONFIRMED, first.advice)
        // Alerte partie depuis, toujours pas vue : il reste.
        val notSeen = Snapshot("active", notified = true, seen = false, acked = false, ended = false, canNotify = true)
        assertEquals(Advice.NOT_CONFIRMED, SosDelivery.view(notSeen, 5_000, null, previous = first).advice)
    }

    @Test fun noAdviceIsRestoredForAnotherSosOrWithoutAdvice() {
        assertNull(SosCard.restoredView("sos-2", advisedId = "sos-1"))
        assertNull(SosCard.restoredView("sos-1", advisedId = null))
    }

    @Test fun advisedSosIsRememberedUntilAParentSawIt() {
        val advised = View(Stage.NOTIFIED, Advice.NOT_CONFIRMED)
        assertEquals("sos-1", SosCard.advisedAfter("sos-1", advised, advisedId = null))
        // Sans conseil (encore) : rien n'est retenu.
        assertNull(SosCard.advisedAfter("sos-1", View(Stage.RECORDED, Advice.NONE), advisedId = null))
        // Un parent a vu : le conseil s'arrête, il ne revient pas à la rotation suivante.
        assertNull(SosCard.advisedAfter("sos-1", View(Stage.SEEN, Advice.NONE), advisedId = "sos-1"))
        // La vue d'un autre SOS ne touche pas au conseil retenu.
        assertEquals("sos-1", SosCard.advisedAfter("sos-2", View(Stage.SEEN, Advice.NONE), advisedId = "sos-1"))
    }

    // --- P13 : appareil sans téléphone ----------------------------------------------------
    @Test fun deviceWithoutTelephonyIsToldUpFront() {
        assertEquals(NoPhone.MAYBE, SosCard.noPhone(hasTelephony = false, dialFailed = false))
    }

    @Test fun aCallButtonThatOpenedNothingIsSaid() {
        assertEquals(NoPhone.CANNOT, SosCard.noPhone(hasTelephony = true, dialFailed = true))
        assertEquals(NoPhone.CANNOT, SosCard.noPhone(hasTelephony = false, dialFailed = true))
    }

    @Test fun phoneWithTelephonyShowsNothingExtra() {
        assertEquals(NoPhone.NONE, SosCard.noPhone(hasTelephony = true, dialFailed = false))
    }
}
