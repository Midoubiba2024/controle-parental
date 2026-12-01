package fr.controleparental.child.location

import fr.controleparental.child.location.SosChoice.RowState
import fr.controleparental.child.location.SosDelivery.Stage
import fr.controleparental.child.location.SosFollow.AckStep
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 14 (revue) : suivi d'un SOS par la boucle du service — décisions pures. */
class SosFollowTest {

    private val settle = SosFollow.POST_SETTLE_MS
    private val max = SosDelivery.FOLLOW_MAX_MS

    // --- P3 : « Aide en route affichée » seulement si l'enfant a pu la voir ----------
    @Test fun helpNotificationPostedScreenOnIsConfirmed() {
        // Tout juste postée, écran allumé : vue.
        assertEquals(AckStep.SEND, SosFollow.notificationAck(childCanSee = true, notificationShowing = true, sincePostedMs = 0))
    }

    @Test fun helpNotificationPostedScreenOffWaits() {
        // Écran éteint (téléphone dans une poche) : jamais confirmée tout de suite.
        assertEquals(AckStep.WAIT, SosFollow.notificationAck(childCanSee = false, notificationShowing = true, sincePostedMs = 0))
        assertEquals(AckStep.WAIT, SosFollow.notificationAck(childCanSee = false, notificationShowing = true, sincePostedMs = 60 * 60_000L))
    }

    @Test fun screenBackOnWithTheNotificationStillThereConfirms() {
        assertEquals(AckStep.SEND, SosFollow.notificationAck(childCanSee = true, notificationShowing = true, sincePostedMs = 10 * 60_000L))
    }

    @Test fun dismissedNotificationIsNeverConfirmed() {
        // Balayée : rien, même écran allumé.
        assertEquals(AckStep.DROP, SosFollow.notificationAck(childCanSee = true, notificationShowing = false, sincePostedMs = settle))
        assertEquals(AckStep.DROP, SosFollow.notificationAck(childCanSee = false, notificationShowing = false, sincePostedMs = 60_000))
    }

    @Test fun aJustPostedNotificationMissingFromTheListIsNotTakenAsDismissed() {
        // Le système l'ajoute à la liste de façon asynchrone : on attend, sans confirmer.
        assertEquals(AckStep.WAIT, SosFollow.notificationAck(childCanSee = true, notificationShowing = false, sincePostedMs = settle - 1))
    }

    @Test fun unknownNotificationStateWaits() {
        assertEquals(AckStep.WAIT, SosFollow.notificationAck(childCanSee = true, notificationShowing = null, sincePostedMs = 60_000))
        assertEquals(AckStep.WAIT, SosFollow.notificationAck(childCanSee = false, notificationShowing = null, sincePostedMs = 0))
    }

    // --- P10 : le SOS précédent est lu aussi quand le courant existe -----------------
    @Test fun previousSosIsReadWhileSomethingRemainsToTell() {
        // Un parent répond « Aide en route » au PREMIER SOS : il doit atteindre l'enfant.
        assertTrue(SosFollow.readPrevious(RowState.PRESENT, previousSettled = false))
        // Déjà annoncé (ou clos) : plus de lecture tant que le courant existe.
        assertFalse(SosFollow.readPrevious(RowState.PRESENT, previousSettled = true))
    }

    @Test fun previousSosStillRelaysWhenTheCurrentOneIsAbsent() {
        // Relais de la diffusion (SosChoice, V2), annoncé ou non.
        assertTrue(SosFollow.readPrevious(RowState.ABSENT, previousSettled = false))
        assertTrue(SosFollow.readPrevious(RowState.ABSENT, previousSettled = true))
    }

    @Test fun previousSosIsNotReadAfterAFailedReadOfTheCurrentOne() {
        // Un seul appel en attente par passage (réseau) : réessayé au passage suivant.
        assertFalse(SosFollow.readPrevious(RowState.ERROR, previousSettled = false))
        assertFalse(SosFollow.readPrevious(RowState.ERROR, previousSettled = true))
    }

    // --- P11 : fin du suivi ------------------------------------------------------------
    @Test fun followStopsOnceHelpComingWasShownOrConfirmed() {
        assertTrue(SosFollow.settled(Stage.HELP_COMING, helpDisplayed = true, ackShown = false))
        assertTrue(SosFollow.settled(Stage.HELP_COMING, helpDisplayed = false, ackShown = true))
        // Pas encore montrée (notifications coupées, par ex.) : on continue.
        assertFalse(SosFollow.settled(Stage.HELP_COMING, helpDisplayed = false, ackShown = false))
    }

    @Test fun followStopsWhenClosedAndContinuesBeforeHelpComing() {
        assertTrue(SosFollow.settled(Stage.RESOLVED, helpDisplayed = false, ackShown = false))
        for (s in listOf(Stage.UNCONFIRMED, Stage.RECORDED, Stage.NOTIFIED, Stage.SEEN)) {
            assertFalse(s.name, SosFollow.settled(s, helpDisplayed = false, ackShown = false))
            // « Aide en route » montrée pour un AUTRE état : ne clôt rien avant la réponse.
            assertFalse(s.name, SosFollow.settled(s, helpDisplayed = true, ackShown = false))
        }
    }

    @Test fun repeatedReadErrorsStopAfterTheFollowDuration() {
        // Âge local connu : borne directe.
        assertFalse(SosFollow.stopAfterReadError(localAgeMs = max, followingForMs = 0))
        assertTrue(SosFollow.stopAfterReadError(localAgeMs = max + 1, followingForMs = 0))
        // Âge inconnu (après un redémarrage) : durée du suivi dans ce processus.
        assertFalse(SosFollow.stopAfterReadError(localAgeMs = null, followingForMs = max))
        assertTrue(SosFollow.stopAfterReadError(localAgeMs = null, followingForMs = max + 1))
        // Le plus grand des deux compte.
        assertTrue(SosFollow.stopAfterReadError(localAgeMs = 60_000, followingForMs = max + 1))
    }

    // --- P4 : processeur gardé éveillé pendant le suivi ----------------------------------
    @Test fun cpuKeptAwakeDuringLiveDiffusionOfAnOpenSos() {
        assertTrue(SosFollow.keepAwake(liveOpen = true, followPending = false, notificationsAllowed = false, ackToSend = false))
    }

    @Test fun cpuKeptAwakeWhileFollowingOnlyIfTheChildCanBeNotified() {
        assertTrue(SosFollow.keepAwake(liveOpen = false, followPending = true, notificationsAllowed = true, ackToSend = false))
        // Notifications coupées : rien ne pourrait s'afficher, pas de wake lock pour ça.
        assertFalse(SosFollow.keepAwake(liveOpen = false, followPending = true, notificationsAllowed = false, ackToSend = false))
    }

    @Test fun cpuKeptAwakeWhileAShownSignalRemainsToSend() {
        assertTrue(SosFollow.keepAwake(liveOpen = false, followPending = false, notificationsAllowed = false, ackToSend = true))
    }

    @Test fun cpuReleasedWhenNothingIsFollowed() {
        // SOS clos, suivi terminé (FOLLOW_MAX_MS), « Aide en route » montrée et confirmée.
        assertFalse(SosFollow.keepAwake(liveOpen = false, followPending = false, notificationsAllowed = true, ackToSend = false))
    }

    @Test fun wakeLockIsBoundedAndRenewedBeforeItExpires() {
        assertTrue(SosFollow.WAKE_LOCK_TIMEOUT_MS in 15 * 60_000L..30 * 60_000L)
        assertTrue(SosFollow.WAKE_LOCK_RENEW_MS < SosFollow.WAKE_LOCK_TIMEOUT_MS)
        // Pas tenu (jamais pris, ou échu) : on le prend.
        assertTrue(SosFollow.renewWakeLock(held = false, nowMs = 0, renewAtMs = Long.MAX_VALUE))
        // Tenu : renouvelé seulement à l'échéance de renouvellement.
        assertFalse(SosFollow.renewWakeLock(held = true, nowMs = 1_000, renewAtMs = 2_000))
        assertTrue(SosFollow.renewWakeLock(held = true, nowMs = 2_000, renewAtMs = 2_000))
    }

    // --- Relecture 1 : pas de wake lock pour un ancien SOS après un redémarrage -------
    @Test fun oldSosAfterARebootWithoutAnySuccessfulReadDoesNotKeepTheCpuAwake() {
        // Âge inconnu (autre démarrage) et aucune lecture réussie (pas de réseau).
        assertFalse(SosFollow.followKeepsAwake(sameBootAge = false, confirmedByRead = false))
        // Même démarrage : âge mesuré, borné par FOLLOW_MAX_MS.
        assertTrue(SosFollow.followKeepsAwake(sameBootAge = true, confirmedByRead = false))
        // Une lecture réussie a confirmé que le SOS est encore suivi.
        assertTrue(SosFollow.followKeepsAwake(sameBootAge = false, confirmedByRead = true))
        // Même suivi, sans wake lock : le CPU n'est jamais gardé éveillé pour lui.
        assertFalse(SosFollow.keepAwake(liveOpen = false, followPending = false, notificationsAllowed = true, ackToSend = false))
    }

    @Test fun ageIsMeasuredInThisBootOnlyWhenItCanBe() {
        assertEquals(60_000L, SosFollow.sameBootAge(localBoot = 3, currentBoot = 3, startedElapsedMs = 40_000, nowElapsedMs = 100_000))
        // Autre démarrage : inconnu.
        assertNull(SosFollow.sameBootAge(localBoot = 2, currentBoot = 3, startedElapsedMs = 40_000, nowElapsedMs = 100_000))
        // Compteur de démarrages illisible : jamais « même démarrage ».
        assertNull(SosFollow.sameBootAge(localBoot = -1, currentBoot = -1, startedElapsedMs = 40_000, nowElapsedMs = 100_000))
        // Départ « dans le futur » : le temps écoulé est reparti de zéro (redémarrage).
        assertNull(SosFollow.sameBootAge(localBoot = 3, currentBoot = 3, startedElapsedMs = 500_000, nowElapsedMs = 100_000))
    }

    @Test fun wallClockStartIsTheFallbackAgeAfterAReboot() {
        val now = 1_800_000_000_000L
        // Même démarrage : le temps écoulé prime.
        assertEquals(5_000L, SosFollow.localAge(sameBootAgeMs = 5_000, nowWallMs = now, startWallMs = now - 60_000))
        // Après un redémarrage : heure murale du déclenchement.
        assertEquals(3 * 60 * 60_000L, SosFollow.localAge(sameBootAgeMs = null, nowWallMs = now, startWallMs = now - 3 * 60 * 60_000L))
        // Ancien SOS hors réseau : arrêté sans attendre 2 h de lectures en échec.
        assertTrue(SosFollow.stopAfterReadError(SosFollow.localAge(null, now, now - 3 * 60 * 60_000L), followingForMs = 0))
        // Inconnu, ou horloge reculée depuis : inconnu.
        assertNull(SosFollow.localAge(sameBootAgeMs = null, nowWallMs = now, startWallMs = null))
        assertNull(SosFollow.localAge(sameBootAgeMs = null, nowWallMs = now, startWallMs = now + 60_000))
    }

    // --- Relecture 2 : l'enfant peut-il VOIR la notification ? ------------------------
    @Test fun childCanSeeOnlyWithTheMainDisplayOnUnlockedAndNoCall() {
        assertTrue(SosFollow.childCanSee(displayOn = true, inCall = false, keyguardLocked = false, dreaming = false, doNotDisturb = false))
    }

    @Test fun proximitySensorDuringACallMeansNotVisible() {
        // Appel en cours : l'écran est éteint par le capteur de proximité (toujours « interactif »).
        assertFalse(SosFollow.childCanSee(displayOn = false, inCall = true, keyguardLocked = false, dreaming = false, doNotDisturb = false))
        // Appel en cours, écran allumé (haut-parleur) : l'écran d'appel couvre tout.
        assertFalse(SosFollow.childCanSee(displayOn = true, inCall = true, keyguardLocked = false, dreaming = false, doNotDisturb = false))
    }

    @Test fun lockedScreenScreensaverAndDoNotDisturbMeanNotVisible() {
        assertFalse(SosFollow.childCanSee(displayOn = true, inCall = false, keyguardLocked = true, dreaming = false, doNotDisturb = false))
        assertFalse(SosFollow.childCanSee(displayOn = true, inCall = false, keyguardLocked = false, dreaming = true, doNotDisturb = false))
        assertFalse(SosFollow.childCanSee(displayOn = true, inCall = false, keyguardLocked = false, dreaming = false, doNotDisturb = true))
        assertFalse(SosFollow.childCanSee(displayOn = false, inCall = false, keyguardLocked = false, dreaming = false, doNotDisturb = false))
    }

    @Test fun anyUnknownStateMeansNotVisible() {
        assertFalse(SosFollow.childCanSee(displayOn = null, inCall = false, keyguardLocked = false, dreaming = false, doNotDisturb = false))
        assertFalse(SosFollow.childCanSee(displayOn = true, inCall = null, keyguardLocked = false, dreaming = false, doNotDisturb = false))
        assertFalse(SosFollow.childCanSee(displayOn = true, inCall = false, keyguardLocked = null, dreaming = false, doNotDisturb = false))
        assertFalse(SosFollow.childCanSee(displayOn = true, inCall = false, keyguardLocked = false, dreaming = false, doNotDisturb = null))
    }

    @Test fun sosCardIsReadableOnlyWithTheDisplayOnAndNoCall() {
        assertTrue(SosFollow.cardCanBeSeen(displayOn = true, inCall = false))
        assertFalse(SosFollow.cardCanBeSeen(displayOn = false, inCall = true))
        assertFalse(SosFollow.cardCanBeSeen(displayOn = true, inCall = true))
        assertFalse(SosFollow.cardCanBeSeen(displayOn = null, inCall = false))
        assertFalse(SosFollow.cardCanBeSeen(displayOn = true, inCall = null))
    }

    // --- Relecture 3 : notification touchée = vue ------------------------------------
    @Test fun tappedHelpNotificationCountsAsSeen() {
        assertEquals("sos-1", SosFollow.tappedHelp(SosFollow.HELP_TAPPED_ACTION, launchedFromHistory = false, sosId = "sos-1"))
    }

    @Test fun otherOpeningsOfTheAppDoNotCountAsSeen() {
        // Réouverture depuis les applis récentes : l'intent d'origine est rejoué.
        assertNull(SosFollow.tappedHelp(SosFollow.HELP_TAPPED_ACTION, launchedFromHistory = true, sosId = "sos-1"))
        // Lanceur, notification « vu », ou id manquant.
        assertNull(SosFollow.tappedHelp("android.intent.action.MAIN", launchedFromHistory = false, sosId = "sos-1"))
        assertNull(SosFollow.tappedHelp(null, launchedFromHistory = false, sosId = "sos-1"))
        assertNull(SosFollow.tappedHelp(SosFollow.HELP_TAPPED_ACTION, launchedFromHistory = false, sosId = null))
        assertNull(SosFollow.tappedHelp(SosFollow.HELP_TAPPED_ACTION, launchedFromHistory = false, sosId = " "))
    }

    // --- Relecture 4 : wake lock pas plus long que nécessaire --------------------------
    @Test fun sosReadClosedOrNeverCreatedDoesNotKeepTheCpuAwake() {
        // ABSENT : clos (rowState d'un SOS résolu) ou inconnu du serveur (jamais créé).
        assertFalse(SosFollow.liveKeepsAwake(RowState.ABSENT))
        assertTrue(SosFollow.liveKeepsAwake(RowState.PRESENT))
        // Pas encore lu, ou lecture en échec : il faut pouvoir le relire.
        assertTrue(SosFollow.liveKeepsAwake(null))
        assertTrue(SosFollow.liveKeepsAwake(RowState.ERROR))
    }

    @Test fun aPendingConfirmationKeepsTheCpuAwakeOnlyAFewMinutes() {
        val seenAt = 1_800_000_000_000L
        assertTrue(SosFollow.ackKeepsAwake(nowWallMs = seenAt, seenAtWallMs = seenAt))
        assertTrue(SosFollow.ackKeepsAwake(nowWallMs = seenAt + SosFollow.ACK_AWAKE_MAX_MS, seenAtWallMs = seenAt))
        assertFalse(SosFollow.ackKeepsAwake(nowWallMs = seenAt + SosFollow.ACK_AWAKE_MAX_MS + 1, seenAtWallMs = seenAt))
        // Horloge reculée : pas de wake lock.
        assertFalse(SosFollow.ackKeepsAwake(nowWallMs = seenAt - 1, seenAtWallMs = seenAt))
        assertTrue(SosFollow.ACK_AWAKE_MAX_MS <= 10 * 60_000L)
    }

    // --- Relecture 5 : mémoire locale bornée -------------------------------------------
    @Test fun persistedEntriesExpireAfterTheFollowDurationInBothDirections() {
        val now = 1_800_000_000_000L
        assertTrue(SosFollow.persistedValid(now, now - max))
        assertFalse(SosFollow.persistedValid(now, now - max - 1))
        // Heure du téléphone changée : bornée aussi vers le futur.
        assertTrue(SosFollow.persistedValid(now, now + max))
        assertFalse(SosFollow.persistedValid(now, now + max + 1))
    }

    @Test fun readSectionKeepsValidEntriesOfItsPrefixOnly() {
        val now = 1_800_000_000_000L
        val all: Map<String, Any?> = mapOf(
            "seen:sos-1" to now - 60_000,
            "seen:sos-old" to now - max - 1,       // expirée
            "seen:" to now,                        // id vide
            "seen:sos-bad" to "pas un nombre",     // illisible
            "wait:sos-2" to now,                   // autre section
        )
        val s = SosFollow.readSection(all, "seen:", now)
        assertEquals(mapOf("sos-1" to now - 60_000), s.valid)
        assertEquals(setOf("seen:sos-old", "seen:", "seen:sos-bad"), s.expiredKeys.toSet())
        assertEquals(mapOf("sos-2" to now), SosFollow.readSection(all, "wait:", now).valid)
    }
}
