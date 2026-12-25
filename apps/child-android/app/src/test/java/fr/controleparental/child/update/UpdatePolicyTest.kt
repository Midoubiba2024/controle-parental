package fr.controleparental.child.update

import fr.controleparental.child.update.UpdatePolicy.Action
import fr.controleparental.child.update.UpdatePolicy.InstallReport
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 18 — Mise à jour automatique de l'app : décision « installer maintenant ? »,
 * report pendant un SOS ou un appel, attente après un échec, codes de
 * PackageInstaller (dont STATUS_PENDING_USER_ACTION), SHA-256 et contrôles de
 * l'APK, lecture du manifeste, cadence des comptes rendus. Données fictives.
 */
class UpdatePolicyTest {

    private val sha = "a".repeat(64)
    private val cert = "c".repeat(64)
    private fun manifest(code: Int = 101, cert: String? = this.cert) =
        UpdatePolicy.Manifest(code, "0.1.0 (build $code)", "$prefix" + "app-$code.apk", sha, 12_000_000L, cert)
    private val manifestUrl = "https://github.com/exemple/controle-parental/releases/download/app-enfant/latest.json"
    private val prefix = "https://github.com/exemple/controle-parental/releases/download/app-enfant/"

    private val calm = UpdatePolicy.Busy(sosLive = false, callActive = false, lastBusyEndedElapsedMs = null)
    private val wall = 1_800_000_000_000L
    /** Essai dont l'instant « pas avant » est passé (prêt à démarrer). */
    private val noAttempts = UpdatePolicy.Attempts(notBeforeWallMs = wall - 1)
    private val now = 10_000_000L

    private fun decide(
        installed: Int = 100,
        m: UpdatePolicy.Manifest = manifest(),
        own: String? = cert,
        canInstall: Boolean = true,
        busy: UpdatePolicy.Busy = calm,
        attempts: UpdatePolicy.Attempts = noAttempts,
        forced: Boolean = false,
        visible: Boolean = true,
        notice: Boolean = true,
    ) = UpdatePolicy.decide(installed, m, own, canInstall, busy, attempts, now, wall, forced, visible, notice)

    // --- Décision ---------------------------------------------------------------

    @Test fun newerVersionInstallsWithoutAnyoneActing() {
        val d = decide()
        assertEquals(Action.DOWNLOAD_AND_INSTALL, d.action)
        assertEquals(UpdatePolicy.STATE_DOWNLOADING, d.state)
    }

    @Test fun sameOrOlderVersionIsUpToDate() {
        assertEquals(Action.UP_TO_DATE, decide(installed = 101).action)
        // Pas de retour arrière : une version publiée plus ancienne n'est jamais installée.
        assertEquals(Action.UP_TO_DATE, decide(installed = 150).action)
        assertEquals(UpdatePolicy.STATE_UP_TO_DATE, decide(installed = 101).state)
    }

    @Test fun sosAndCallOnlyLengthenTheUsualWait() {
        // Règle n° 3 et invariant (b) : pendant un SOS, un appel ou juste après, on attend —
        // exactement comme avant l'instant « pas avant » au calme.
        val sos = decide(busy = calm.copy(sosLive = true))
        val call = decide(busy = calm.copy(callActive = true))
        val recent = decide(busy = calm.copy(lastBusyEndedElapsedMs = now - 60_000L))
        val notYet = decide(attempts = noAttempts.copy(notBeforeWallMs = wall + 60_000L))
        for (d in listOf(sos, call, recent)) assertEquals(notYet, d)
        assertEquals(Action.WAIT_START, notYet.action)
        assertNull(notYet.state)
    }

    @Test fun everyInstallationStartWaitsARandomDelay() {
        // Nouvelle version, essai dû ou commande forcée : d'abord un instant « pas avant ».
        val fresh = noAttempts.copy(notBeforeWallMs = null)
        assertEquals(Action.SCHEDULE_START, decide(attempts = fresh).action)
        assertEquals(Action.SCHEDULE_START, decide(attempts = fresh, forced = true).action)
        // 3 min + 0–27 min dans l'APK livré.
        assertEquals(3 * 60_000L, UpdatePolicy.startDelayMs(0.0, 180_000L, 1_620_000L))
        assertEquals(30 * 60_000L, UpdatePolicy.startDelayMs(1.0, 180_000L, 1_620_000L))
        assertEquals(3 * 60_000L + 810_000L, UpdatePolicy.startDelayMs(0.5, 180_000L, 1_620_000L))
        assertEquals(UpdatePolicy.START_DELAY_MAX_MS, UpdatePolicy.startDelayMs(9.0, 180_000L, 1_620_000L * 10))
        // Instant gardé trop loin dans le futur (horloge changée) : ignoré, nouveau tirage.
        assertEquals(Action.SCHEDULE_START, decide(attempts = noAttempts.copy(notBeforeWallMs = wall + 31 * 60_000L)).action)
        assertEquals(Action.WAIT_START, decide(attempts = noAttempts.copy(notBeforeWallMs = wall + 29 * 60_000L)).action)
    }

    @Test fun whatLeavesThePhoneIsTheSameDuringACall() {
        // Fonction PURE « ce qui part » : même rapport et même décision d'envoi, appel en
        // cours ou non, pour chaque état local × âge du dernier compte rendu × forcé ou non.
        val states = allStates
        val ages = listOf(60_000L, 51 * 60_000L, 6 * 60 * 60_000L, null)
        val busies = listOf(calm.copy(callActive = true), calm.copy(sosLive = true), calm.copy(lastBusyEndedElapsedMs = now - 60_000L),
            calm.copy(lastBusyEndedElapsedMs = now + 60_000L),
            // LOT 19b : la retenue « urgence » dérive du 112 et des appels ; sonnerie, carte Important.
            calm.copy(emergencyHold = true), calm.copy(ringing = true), calm.copy(importantCard = true))
        for (state in states) for (age in ages) for (forcedAsked in listOf(false, true)) for (retry in listOf(null, wall + 20 * 60_000L)) {
            for (notBefore in listOf(null, wall + 60_000L, wall - 60_000L)) {
                val local = UpdatePolicy.Report(state, if (state == UpdatePolicy.STATE_FAILED) UpdatePolicy.NETWORK else null, 101)
                val attempts = UpdatePolicy.Attempts(retryAtWallMs = retry, notBeforeWallMs = notBefore)
                val forced = forcedAsked && UpdatePolicy.forceHonoured(state)
                fun leaves(busy: UpdatePolicy.Busy): Pair<UpdatePolicy.Report?, Boolean> {
                    val d = decide(busy = busy, attempts = attempts, forced = forced)
                    val out = UpdatePolicy.outgoing(d, local, 101)
                    val sent = out != null && UpdatePolicy.shouldReport(local, age?.let { wall - it }, out, wall)
                    return out to sent
                }
                val calmOut = leaves(calm)
                val calmAction = decide(attempts = attempts, forced = forced).action
                for (b in busies) {
                    val what = "état $state, âge $age, forcé $forcedAsked, essai $retry, pas avant $notBefore"
                    if (calmAction == Action.DOWNLOAD_AND_INSTALL) {
                        // Seul cas où l'appel change quelque chose : le démarrage est repoussé, et
                        // ce qui part reste l'état précédent (risque résiduel A, docs/22 §5).
                        assertEquals(what, UpdatePolicy.outgoing(UpdatePolicy.Decision(Action.WAIT_START, null, null), local, 101), leaves(b).first)
                    } else assertEquals(what, calmOut, leaves(b))
                }
            }
        }
    }

    private val allStates = listOf(UpdatePolicy.STATE_UNKNOWN, UpdatePolicy.STATE_UP_TO_DATE, UpdatePolicy.STATE_UPDATE_AVAILABLE,
        UpdatePolicy.STATE_DOWNLOADING, UpdatePolicy.STATE_INSTALLING, UpdatePolicy.STATE_NEEDS_PERMISSION,
        UpdatePolicy.STATE_PENDING_USER_ACTION, UpdatePolicy.STATE_FAILED, UpdatePolicy.STATE_INCOMPATIBLE, UpdatePolicy.STATE_CHECK_FAILED)

    @Test fun aStaleNotBeforeNeverSurvivesABlock() {
        // Chaque blocage autre que le « pas avant » lui-même le retire : le prochain essai tire neuf.
        val passed = noAttempts.copy(notBeforeWallMs = wall - 60 * 60_000L)
        val blocks = listOf(
            decide(installed = 101, attempts = passed),
            decide(own = "d".repeat(64), attempts = passed),
            decide(canInstall = false, attempts = passed),
            decide(notice = false, attempts = passed),
            decide(visible = false, attempts = passed),
            decide(attempts = passed.copy(retryAtWallMs = wall + 60_000L)),
            decide(attempts = passed.copy(installingVersion = 101, installStartedWallMs = wall - 60_000L)),
        )
        for (d in blocks) assertTrue("${d.action}", UpdatePolicy.clearsNotBefore(d.action))
        assertTrue("manifeste injoignable", UpdatePolicy.clearsNotBefore(null))
        for (a in listOf(Action.SCHEDULE_START, Action.WAIT_START, Action.DOWNLOAD_AND_INSTALL)) assertFalse("$a", UpdatePolicy.clearsNotBefore(a))
        // Après le blocage (« pas avant » retiré), un nouvel essai tire un nouveau délai.
        assertEquals(Action.SCHEDULE_START, decide(attempts = passed.copy(notBeforeWallMs = null)).action)
    }

    @Test fun forcingAfterAFailureReallyLiftsTheWait() {
        // failed, nouvel essai dans 20 min : le parent force → seul reste le tirage de démarrage.
        val failed = UpdatePolicy.Attempts(retryAtWallMs = wall + 20 * 60_000L)
        assertEquals(Action.WAIT_RETRY, decide(attempts = failed).action)
        assertTrue(UpdatePolicy.forceHonoured(UpdatePolicy.STATE_FAILED))
        val forced = UpdatePolicy.afterForce(failed)
        assertNull("attente après échec effacée pour de bon", forced.retryAtWallMs)
        assertEquals(Action.SCHEDULE_START, decide(attempts = forced, forced = true).action)
        // Vérifications suivantes, NON forcées : plus d'attente après échec, seulement le tirage.
        val drawn = forced.copy(notBeforeWallMs = wall + 5 * 60_000L)
        assertEquals(Action.WAIT_START, decide(attempts = drawn).action)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(attempts = drawn.copy(notBeforeWallMs = wall - 1)).action)
    }

    @Test fun waitingKeepsThePreviousState() {
        val wait = UpdatePolicy.Decision(Action.WAIT_START, null, null)
        fun r(s: String, d: String? = null) = UpdatePolicy.Report(s, d, 101)
        assertEquals(r(UpdatePolicy.STATE_FAILED, UpdatePolicy.NETWORK), UpdatePolicy.outgoing(wait, r(UpdatePolicy.STATE_FAILED, UpdatePolicy.NETWORK), 101))
        assertEquals(r(UpdatePolicy.STATE_PENDING_USER_ACTION, UpdatePolicy.USER_ACTION_REQUIRED),
            UpdatePolicy.outgoing(wait, r(UpdatePolicy.STATE_PENDING_USER_ACTION, UpdatePolicy.USER_ACTION_REQUIRED), 101))
        assertEquals(r(UpdatePolicy.STATE_DOWNLOADING), UpdatePolicy.outgoing(wait, r(UpdatePolicy.STATE_DOWNLOADING), 101))
        // À jour, inconnu, vérification impossible : « nouvelle version en attente ».
        for (s in listOf(UpdatePolicy.STATE_UP_TO_DATE, UpdatePolicy.STATE_UNKNOWN, UpdatePolicy.STATE_CHECK_FAILED)) {
            assertEquals(r(UpdatePolicy.STATE_UPDATE_AVAILABLE), UpdatePolicy.outgoing(wait, r(s), 101))
        }
        assertEquals(r(UpdatePolicy.STATE_UPDATE_AVAILABLE), UpdatePolicy.outgoing(wait, null, 101))
        assertNull("supervision non visible : rien", UpdatePolicy.outgoing(UpdatePolicy.Decision(Action.SUSPENDED, null, null), r(UpdatePolicy.STATE_FAILED), 101))
    }

    @Test fun parentsForcedRetryOnlyAfterAFailure() {
        assertTrue(UpdatePolicy.forceHonoured(UpdatePolicy.STATE_FAILED))
        assertTrue(UpdatePolicy.forceHonoured(UpdatePolicy.STATE_CHECK_FAILED))
        for (s in listOf(UpdatePolicy.STATE_PENDING_USER_ACTION, UpdatePolicy.STATE_UPDATE_AVAILABLE, UpdatePolicy.STATE_DOWNLOADING,
            UpdatePolicy.STATE_UP_TO_DATE, UpdatePolicy.STATE_NEEDS_PERMISSION, null)) assertFalse("$s", UpdatePolicy.forceHonoured(s))
    }

    @Test fun quietTimeAfterACallIsRandomPerEpisode() {
        // 3 min + tirage 0–27 min (injecté ici) : l'heure de mise à jour ne date pas la fin d'un appel.
        assertEquals(3 * 60_000L, UpdatePolicy.quietAfterBusyMs(0.0))
        assertEquals(3 * 60_000L + 27 * 60_000L / 2, UpdatePolicy.quietAfterBusyMs(0.5))
        assertEquals(30 * 60_000L, UpdatePolicy.quietAfterBusyMs(1.0))
        assertEquals(30 * 60_000L, UpdatePolicy.quietAfterBusyMs(7.0))
        val ended = now - 20 * 60_000L
        val long = calm.copy(lastBusyEndedElapsedMs = ended, quietAfterMs = UpdatePolicy.quietAfterBusyMs(0.9))
        val short = calm.copy(lastBusyEndedElapsedMs = ended, quietAfterMs = UpdatePolicy.quietAfterBusyMs(0.1))
        assertEquals(Action.WAIT_START, decide(busy = long).action)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(busy = short).action)
        // Jamais moins de 3 min, même avec une valeur incohérente ; fin datée dans le futur = occupé.
        assertEquals(Action.WAIT_START, decide(busy = calm.copy(lastBusyEndedElapsedMs = now - 60_000L, quietAfterMs = 0L)).action)
        assertTrue(UpdatePolicy.isBusy(calm.copy(lastBusyEndedElapsedMs = now + 5_000L), now))
    }

    @Test fun aWaitingUpdateNeverRevealsCalls() {
        // Mise à jour en attente (autorisation, appui Android 8–11, échec récent) : un appel
        // ne change RIEN à ce qui est remonté.
        val inCall = calm.copy(callActive = true)
        assertEquals(decide(canInstall = false), decide(canInstall = false, busy = inCall))
        val waiting = noAttempts.copy(retryAtWallMs = wall + 20 * 60_000L)
        assertEquals(decide(attempts = waiting), decide(attempts = waiting, busy = inCall))
        val inFlight = noAttempts.copy(installingVersion = 101, installStartedWallMs = wall - 60_000L)
        assertEquals(decide(attempts = inFlight), decide(attempts = inFlight, busy = inCall))
        assertEquals(decide(notice = false), decide(notice = false, busy = calm.copy(sosLive = true)))
    }

    @Test fun nothingAtAllWithoutAVisibleSupervisionNotification() {
        for (busy in listOf(calm, calm.copy(callActive = true), calm.copy(sosLive = true))) {
            val d = decide(visible = false, busy = busy)
            assertEquals(Action.SUSPENDED, d.action)
            assertNull("aucun état remonté", d.state)
            assertNull(d.detail)
        }
        assertEquals(Action.SUSPENDED, decide(visible = false, forced = true).action)
        assertEquals(Action.SUSPENDED, decide(visible = false, installed = 101).action)
    }

    @Test fun noInstallWhenTheChildCannotBeToldAboutIt() {
        // Android 12+, notifications de l'appli ou canal « Mises à jour » coupés : pas
        // d'installation silencieuse (invariant a), le parent le voit.
        val d = decide(notice = false)
        assertEquals(Action.NOTICE_OFF, d.action)
        assertEquals(UpdatePolicy.STATE_NEEDS_PERMISSION, d.state)
        assertEquals(UpdatePolicy.UPDATE_NOTICE_OFF, d.detail)
        assertEquals(Action.NOTICE_OFF, decide(notice = false, forced = true).action)
    }

    @Test fun forcedRetryNeverOverridesSosOrCall() {
        assertEquals(Action.WAIT_START, decide(busy = calm.copy(sosLive = true), forced = true).action)
        assertEquals(Action.WAIT_START, decide(busy = calm.copy(callActive = true), forced = true).action)
    }

    @Test fun waitsAFewMinutesAfterACallOrSos() {
        val justEnded = calm.copy(lastBusyEndedElapsedMs = now - 60_000L)
        assertEquals(Action.WAIT_START, decide(busy = justEnded).action)
        val longAgo = calm.copy(lastBusyEndedElapsedMs = now - UpdatePolicy.QUIET_AFTER_BUSY_MS)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(busy = longAgo).action)
    }

    @Test fun sosStateFollowsTheServerOnceKnown() {
        // SOS clos par le parent (lu « absent » par la localisation) : la mise à jour n'attend plus.
        assertFalse(UpdatePolicy.sosActive(coordinatorLiveOpen = false, inLocalWindow = true))
        assertTrue(UpdatePolicy.sosActive(coordinatorLiveOpen = true, inLocalWindow = false))
        // Pas encore évalué (juste après un redémarrage) : la fenêtre locale de 15 min, par prudence.
        assertTrue(UpdatePolicy.sosActive(coordinatorLiveOpen = null, inLocalWindow = true))
        assertFalse(UpdatePolicy.sosActive(coordinatorLiveOpen = null, inLocalWindow = false))
    }

    @Test fun everyCallModeCounts() {
        assertTrue(UpdatePolicy.callActive(UpdatePolicy.MODE_RINGTONE))
        assertTrue(UpdatePolicy.callActive(UpdatePolicy.MODE_IN_CALL))
        assertTrue(UpdatePolicy.callActive(UpdatePolicy.MODE_IN_COMMUNICATION))
        assertTrue(UpdatePolicy.callActive(UpdatePolicy.MODE_CALL_SCREENING))
        assertFalse(UpdatePolicy.callActive(0))
        assertFalse(UpdatePolicy.callActive(null))
    }

    @Test fun missingInstallPermissionAsksForIt() {
        val d = decide(canInstall = false)
        assertEquals(Action.ASK_PERMISSION, d.action)
        assertEquals(UpdatePolicy.STATE_NEEDS_PERMISSION, d.state)
    }

    @Test fun debugBuildSignedByAnotherKeyDownloadsNothing() {
        val d = decide(own = "d".repeat(64))
        assertEquals(Action.INCOMPATIBLE, d.action)
        assertEquals(UpdatePolicy.STATE_INCOMPATIBLE, d.state)
        assertEquals(UpdatePolicy.SIGNATURE_MISMATCH, d.detail)
        // Empreinte non publiée ou illisible : Android vérifiera (et l'APK téléchargé aussi).
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(m = manifest(cert = null), own = "d".repeat(64)).action)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(own = null).action)
    }

    @Test fun waitsAfterAFailureUnlessTheParentForcesARetry() {
        val later = noAttempts.copy(retryAtWallMs = wall + 120_000L)
        assertEquals(Action.WAIT_RETRY, decide(attempts = later).action)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(attempts = later, forced = true).action)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(attempts = noAttempts.copy(retryAtWallMs = wall - 1)).action)
        // Horloge reculée (date de nouvel essai absurde) : on n'attend pas des jours.
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(attempts = noAttempts.copy(retryAtWallMs = wall + 86_400_000L)).action)
        assertEquals(Action.WAIT_RETRY, decide(attempts = noAttempts.copy(retryAtWallMs = wall + UpdatePolicy.USER_ACTION_RETRY_MAX_MS)).action)
    }

    @Test fun doesNotRestartAnInstallationAlreadyInProgress() {
        val inFlight = noAttempts.copy(installingVersion = 101, installStartedWallMs = wall - 60_000L)
        assertEquals(Action.WAIT_INSTALL, decide(attempts = inFlight).action)
        // Une version encore plus récente publiée entre-temps : on la prend.
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(m = manifest(102), attempts = inFlight).action)
    }

    @Test fun anUnansweredInstallationIsReportedInsteadOfStayingInProgressForever() {
        val inFlight = noAttempts.copy(installingVersion = 101, installStartedWallMs = wall - UpdatePolicy.INSTALL_TIMEOUT_MS)
        val lost = decide(attempts = inFlight)
        assertEquals(Action.INSTALL_LOST, lost.action)
        // Le parent lit « Android n'a pas répondu à temps », plus « installation en cours ».
        assertEquals(
            UpdatePolicy.Report(UpdatePolicy.STATE_FAILED, UpdatePolicy.INSTALL_TIMEOUT, 101),
            UpdatePolicy.outgoing(lost, UpdatePolicy.Report(UpdatePolicy.STATE_INSTALLING, null, 101), 101),
        )
        // Même réponse pendant un SOS ou un appel (invariant b) : rien n'en transparaît.
        assertEquals(lost, decide(attempts = inFlight, busy = calm.copy(callActive = true)))
        assertEquals(lost, decide(attempts = inFlight, busy = calm.copy(sosLive = true)))
        // Horloge reculée : âge de l'essai inconnu, on n'attend pas des jours.
        assertEquals(Action.INSTALL_LOST, decide(attempts = inFlight.copy(installStartedWallMs = wall + 86_400_000L)).action)
        // Une fois les marques retirées (AppUpdater) : attente, puis nouvel essai.
        assertEquals(Action.WAIT_RETRY, decide(attempts = noAttempts.copy(retryAtWallMs = wall + UpdatePolicy.backoffMs(1))).action)
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(attempts = noAttempts.copy(retryAtWallMs = wall)).action)
    }

    @Test fun backoffGrowsThenCaps() {
        assertEquals(60_000L, UpdatePolicy.backoffMs(1))
        assertEquals(120_000L, UpdatePolicy.backoffMs(2))
        assertEquals(240_000L, UpdatePolicy.backoffMs(3))
        assertEquals(UpdatePolicy.RETRY_MAX_MS, UpdatePolicy.backoffMs(6))
        assertEquals(UpdatePolicy.RETRY_MAX_MS, UpdatePolicy.backoffMs(500))
    }

    // --- PackageInstaller -----------------------------------------------------------

    @Test fun pendingUserActionAsksTheChildAndRetriesLessAndLessOften() {
        val o = UpdatePolicy.installOutcome(InstallReport(UpdatePolicy.STATUS_PENDING_USER_ACTION), failures = 0, userActionPrompts = 1)
        assertEquals(UpdatePolicy.STATE_PENDING_USER_ACTION, o.state)
        assertEquals(UpdatePolicy.USER_ACTION_REQUIRED, o.detail)
        assertTrue("notification « Touche pour installer la mise à jour »", o.askUser)
        assertEquals(30 * 60_000L, o.retryInMs)
        // Attente croissante : 30 min, 1 h, 2 h, 4 h, puis 8 h au plus.
        val waits = (1..7).map { UpdatePolicy.installOutcome(InstallReport(UpdatePolicy.STATUS_PENDING_USER_ACTION), 0, it).retryInMs }
        assertEquals(listOf(30L, 60L, 120L, 240L, 480L, 480L, 480L).map { it * 60_000L }, waits)
    }

    @Test fun android8To11AlwaysAskAndRetryWithoutLooping() {
        // Android 8 à 11 : pas d'installation silencieuse possible.
        assertFalse(UpdatePolicy.silentInstallSupported(26))
        assertFalse(UpdatePolicy.silentInstallSupported(30))
        assertTrue(UpdatePolicy.silentInstallSupported(31))
        assertTrue(UpdatePolicy.silentInstallSupported(35))
        // Android demande un appui → notification « Touche pour installer » + nouvel essai dans 30 min.
        val o = UpdatePolicy.installOutcome(InstallReport(UpdatePolicy.STATUS_PENDING_USER_ACTION), failures = 0, userActionPrompts = 1)
        assertTrue(o.askUser)
        val retryAt = wall + o.retryInMs!!
        // Pendant ces 30 minutes : rien n'est retéléchargé ni réinstallé (pas de boucle de notifications)…
        assertEquals(Action.WAIT_RETRY, decide(attempts = noAttempts.copy(retryAtWallMs = retryAt)).action)
        // … sauf si le parent force un nouvel essai ;
        assertEquals(Action.DOWNLOAD_AND_INSTALL, decide(attempts = noAttempts.copy(retryAtWallMs = retryAt), forced = true).action)
        // … puis nouvel essai automatique une fois le délai passé.
        assertEquals(Action.DOWNLOAD_AND_INSTALL,
            UpdatePolicy.decide(100, manifest(), cert, true, calm, noAttempts.copy(retryAtWallMs = retryAt), now, retryAt, false, true, true).action)
    }

    @Test fun downloadIsCappedToTheAnnouncedSize() {
        assertEquals(12_000_000L + 64 * 1024, UpdatePolicy.maxDownloadBytes(12_000_000L))
        assertEquals(150L * 1024 * 1024, UpdatePolicy.maxDownloadBytes(null))
        assertEquals(150L * 1024 * 1024, UpdatePolicy.maxDownloadBytes(0L))
    }

    @Test fun installFailuresAreReportedAndRetried() {
        val storage = UpdatePolicy.installOutcome(InstallReport(UpdatePolicy.STATUS_FAILURE_STORAGE), failures = 2)
        assertEquals(UpdatePolicy.STATE_FAILED, storage.state)
        assertEquals(UpdatePolicy.STORAGE, storage.detail)
        assertEquals(UpdatePolicy.backoffMs(2), storage.retryInMs)
        assertFalse(storage.askUser)
        val unknown = UpdatePolicy.installOutcome(InstallReport(42), failures = 1)
        assertEquals("install_failed", unknown.detail)
        assertNotNull(unknown.retryInMs)
        for (s in listOf(1, 2, 3, 4, 5, 6, 7, 8)) {
            val o = UpdatePolicy.installOutcome(InstallReport(s), failures = 1)
            assertEquals(UpdatePolicy.STATE_FAILED, o.state)
            assertTrue("code court : ${o.detail}", Regex("^[a-z][a-z0-9_]{0,63}$").matches(o.detail!!))
        }
        val success = UpdatePolicy.installOutcome(InstallReport(UpdatePolicy.STATUS_SUCCESS), failures = 0)
        assertNull(success.retryInMs)
    }

    // --- SHA-256 et contrôles de l'APK ----------------------------------------------

    @Test fun sha256MatchesKnownVectors() {
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", UpdatePolicy.sha256Hex(ByteArray(0)))
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            UpdatePolicy.sha256Hex("abc".byteInputStream()),
        )
        // Lecture par blocs : même résultat qu'en une fois, sur plus d'un bloc.
        val big = ByteArray(200_000) { (it % 251).toByte() }
        assertEquals(UpdatePolicy.sha256Hex(big), UpdatePolicy.sha256Hex(big.inputStream()))
    }

    @Test fun archiveChecksRefuseAnythingThatDoesNotMatch() {
        val m = manifest()
        val own = setOf(cert)
        fun verify(fileSha: String = sha, pkg: String? = "fr.controleparental.child", version: Long? = 101L, certs: Set<String> = own) =
            UpdatePolicy.verifyArchive(m, fileSha, "fr.controleparental.child", pkg, version, own, certs)
        assertNull(verify())
        assertNull("empreinte en majuscules acceptée", verify(fileSha = sha.uppercase()))
        assertEquals(UpdatePolicy.CHECKSUM_MISMATCH, verify(fileSha = "b".repeat(64)))
        assertEquals(UpdatePolicy.PACKAGE_MISMATCH, verify(pkg = "com.exemple.autre"))
        assertEquals(UpdatePolicy.ARCHIVE_UNREADABLE, verify(pkg = null))
        assertEquals(UpdatePolicy.VERSION_MISMATCH, verify(version = 100L))
        assertEquals(UpdatePolicy.SIGNATURE_MISMATCH, verify(certs = setOf("d".repeat(64))))
        assertEquals(UpdatePolicy.SIGNATURE_MISMATCH, verify(certs = emptySet()))
    }

    @Test fun spaceCheckKeepsAMargin() {
        assertTrue(UpdatePolicy.enoughSpace(1_000_000_000L, 12_000_000L))
        assertFalse(UpdatePolicy.enoughSpace(60_000_000L, 12_000_000L))
    }

    // --- Manifeste -----------------------------------------------------------------

    private val good = """
        {"versionCode": 101, "versionName": "0.1.0 (build 101)",
         "apkUrl": "https://github.com/exemple/controle-parental/releases/download/app-enfant/controle-parental-enfant-v101.apk",
         "sha256": "${"A".repeat(64)}", "size": 12345678,
         "signingCertSha256": "${"CC:".repeat(31)}CC", "commit": "abc1234"}
    """.trimIndent()

    @Test fun readsTheManifest() {
        assertEquals(prefix, UpdatePolicy.apkUrlPrefix(manifestUrl))
        assertEquals(prefix, UpdatePolicy.apkUrlPrefix("$manifestUrl?t=1"))
        val m = UpdatePolicy.parseManifest(good, allowCleartext = false, apkPrefix = prefix)!!
        assertEquals(101, m.versionCode)
        assertEquals("0.1.0 (build 101)", m.versionName)
        assertEquals("a".repeat(64), m.sha256)
        assertEquals("c".repeat(64), m.signingCertSha256)
        assertEquals(12_345_678L, m.size)
    }

    @Test fun refusesInvalidManifests() {
        assertNull(UpdatePolicy.parseManifest("pas du json", false, prefix))
        assertNull(UpdatePolicy.parseManifest(good.replace("101,", "0,"), false, prefix))
        assertNull("sha256 manquant", UpdatePolicy.parseManifest(good.replace("A".repeat(64), "1234"), false, prefix))
        assertNull("empreinte de certificat illisible", UpdatePolicy.parseManifest(good.replace("CC:", "ZZ:"), false, prefix))
        assertNull("http refusé hors essai", UpdatePolicy.parseManifest(good.replace("https://", "http://"), false, prefix))
        assertNotNull("http permis pour la variante d'essai", UpdatePolicy.parseManifest(good.replace("https://", "http://"), true, prefix.replace("https://", "http://")))
        assertNull("autre schéma", UpdatePolicy.parseManifest(good.replace("https://", "file://"), true, prefix))
        val noCert = UpdatePolicy.parseManifest(good.replace(Regex(""",\s*"signingCertSha256":\s*"[^"]*""""), ""), false, prefix)
        assertNotNull(noCert)
        assertNull(noCert!!.signingCertSha256)
    }

    @Test fun apkMustComeFromTheAppReleaseOnly() {
        fun with(url: String) = UpdatePolicy.parseManifest(good.replace(
            "https://github.com/exemple/controle-parental/releases/download/app-enfant/controle-parental-enfant-v101.apk", url), false, prefix)
        assertNotNull("casse du propriétaire indifférente (GitHub)",
            with("https://github.com/EXEMPLE/controle-parental/releases/download/app-enfant/a.apk"))
        assertNull("autre dépôt", with("https://github.com/pirate/controle-parental/releases/download/app-enfant/a.apk"))
        assertNull("autre Release", with("https://github.com/exemple/controle-parental/releases/download/v9/a.apk"))
        assertNull("autre site", with("https://exemple.fr/app-enfant/a.apk"))
        assertNull("remontée de dossier", with("${prefix}../v9/a.apk"))
        assertNull("sous-dossier", with("${prefix}x/a.apk"))
        assertNull("paramètres", with("${prefix}a.apk?x=1"))
        assertNull("pas un APK", with("${prefix}a.zip"))
        assertNull("préfixe trop court refusé", UpdatePolicy.parseManifest(good, false, "https://"))
        // Variante d'essai : serveur local, à côté du manifeste.
        assertTrue(UpdatePolicy.apkUrlAllowed("http://10.0.2.2:8099/controle-parental-enfant-v101.apk",
            UpdatePolicy.apkUrlPrefix("http://10.0.2.2:8099/latest.json")))
    }

    @Test fun manifestUrlCarriesACacheBuster() {
        assertEquals("https://h/l.json?t=1800000000", UpdatePolicy.manifestUrlWithBuster("https://h/l.json", wall))
        assertEquals("https://h/l.json?a=1&t=1800000000", UpdatePolicy.manifestUrlWithBuster("https://h/l.json?a=1", wall))
    }

    // --- Comptes rendus ----------------------------------------------------------------

    @Test fun reportsOnChangeAndPeriodically() {
        val r = UpdatePolicy.Report(UpdatePolicy.STATE_FAILED, UpdatePolicy.NETWORK, 101)
        assertTrue("premier compte rendu", UpdatePolicy.shouldReport(null, null, r, wall))
        assertFalse(UpdatePolicy.shouldReport(r, wall - 60_000L, r, wall))
        assertTrue("changement", UpdatePolicy.shouldReport(r, wall - 60_000L, r.copy(detail = UpdatePolicy.STORAGE), wall))
        assertTrue("15 min", UpdatePolicy.shouldReport(r, wall - UpdatePolicy.REPORT_EVERY_MS, r, wall))
        val ok = UpdatePolicy.Report(UpdatePolicy.STATE_UP_TO_DATE, null, 101)
        assertFalse("à jour : toutes les 6 h", UpdatePolicy.shouldReport(ok, wall - UpdatePolicy.REPORT_EVERY_MS, ok, wall))
        assertTrue(UpdatePolicy.shouldReport(ok, wall - UpdatePolicy.REPORT_EVERY_UP_TO_DATE_MS, ok, wall))
        assertTrue("horloge reculée", UpdatePolicy.shouldReport(ok, wall + 60_000L, ok, wall))
    }

    @Test fun unreachableManifestIsNotAlarmingAtFirst() {
        assertEquals(UpdatePolicy.STATE_UNKNOWN, UpdatePolicy.stateWhenManifestMissing(1, null))
        assertEquals(UpdatePolicy.STATE_UP_TO_DATE, UpdatePolicy.stateWhenManifestMissing(5, UpdatePolicy.STATE_UP_TO_DATE))
        assertEquals(UpdatePolicy.STATE_UNKNOWN, UpdatePolicy.stateWhenManifestMissing(5, UpdatePolicy.STATE_DOWNLOADING))
        assertEquals(UpdatePolicy.STATE_CHECK_FAILED, UpdatePolicy.stateWhenManifestMissing(UpdatePolicy.CHECK_FAILED_AFTER, UpdatePolicy.STATE_UP_TO_DATE))
    }
}
