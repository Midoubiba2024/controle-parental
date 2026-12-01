package fr.controleparental.child.service

import android.content.pm.ServiceInfo
import fr.controleparental.child.service.FgsPolicy.Origin
import fr.controleparental.child.service.FgsPolicy.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 13d — matrice version d'Android × situation du démarrage du service de
 * supervision (docs/15-LOT13-FIABILITE.md).
 */
class FgsPolicyTest {

    private val special = FgsPolicy.TYPE_SPECIAL_USE
    private val location = FgsPolicy.TYPE_LOCATION

    @Test fun constantsMatchAndroid() {
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE, FgsPolicy.TYPE_SPECIAL_USE)
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION, FgsPolicy.TYPE_LOCATION)
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_NONE, FgsPolicy.TYPE_NONE)
    }

    @Test fun android14And15AlwaysUseSpecialUseNeverDataSync() {
        for (sdk in listOf(34, 35)) {
            for (perm in listOf(true, false)) {
                val attempts = FgsPolicy.typeAttempts(sdk, perm)
                assertTrue(attempts.isNotEmpty())
                // Chaque essai contient specialUse ; aucun ne contient dataSync (1).
                attempts.forEach {
                    assertEquals(special, it and special)
                    assertEquals(0, it and ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                }
                // Le dernier essai n'a aucune condition préalable.
                assertEquals(special, attempts.last())
            }
        }
    }

    @Test fun locationTypeIsTriedFirstWheneverPermissionIsGranted() {
        // S5 — redémarrage, mise à jour, relance auto : l'app n'est pas à l'écran.
        // On ne présume plus du refus : Android décide (exemptions : position
        // « toujours », Renforcé, délai de grâce…). Sous Android 14+, un refus est
        // une SecurityException, rattrapée ; l'essai suivant (specialUse) passe.
        for (sdk in 34..35) assertEquals(listOf(special or location, special), FgsPolicy.typeAttempts(sdk, hasLocationPermission = true))
        // Android 10 à 13 : specialUse n'existe pas encore.
        for (sdk in 29..33) assertEquals(listOf(location, 0), FgsPolicy.typeAttempts(sdk, hasLocationPermission = true))
        // Android 8 et 9 : pas de type de service.
        for (sdk in 26..28) assertEquals(listOf(0), FgsPolicy.typeAttempts(sdk, hasLocationPermission = true))
    }

    @Test fun withoutLocationPermissionNoLocationType() {
        for (sdk in 34..35) assertEquals(listOf(special), FgsPolicy.typeAttempts(sdk, hasLocationPermission = false))
        for (sdk in 26..33) assertEquals(listOf(0), FgsPolicy.typeAttempts(sdk, hasLocationPermission = false))
    }

    @Test fun originIsAppWhenTheAppIsOnScreen() {
        // La surveillance (ou le système) relance pendant que l'enfant utilise l'app :
        // le démarrage compte comme « app ouverte ».
        assertEquals(Origin.APP, FgsPolicy.originFor(appOnScreen = true, wire = "watchdog"))
        assertEquals(Origin.APP, FgsPolicy.originFor(appOnScreen = true, wire = null))
        assertEquals(Origin.BOOT, FgsPolicy.originFor(appOnScreen = false, wire = "boot"))
        assertEquals(Origin.SYSTEM_RESTART, FgsPolicy.originFor(appOnScreen = false, wire = null))
        // Demandé « app » mais l'app n'est plus à l'écran au démarrage (tour 3, T6) :
        // Android n'accorde pas l'accès « pendant l'utilisation », ce n'est pas « app ».
        assertEquals(Origin.SYSTEM_RESTART, FgsPolicy.originFor(appOnScreen = false, wire = "app"))
    }

    // --- S5 : accès EFFECTIF à la position, app fermée -------------------------

    private fun effective(
        sdk: Int,
        obtained: Int,
        origin: Origin,
        deviceOwner: Boolean = false,
        perm: Boolean = true,
        bg: Boolean = false,
        was: Boolean = false,
    ) = FgsPolicy.locationEffective(sdk, obtained, origin, deviceOwner, perm, bg, was)

    @Test fun android14And15AccessFollowsTheTypeActuallyObtained() {
        for (sdk in 34..35) {
            // Redémarrage, « pendant l'utilisation » : location refusé (SecurityException) → specialUse seul.
            for (o in listOf(Origin.BOOT, Origin.UPDATE, Origin.WATCHDOG, Origin.SYSTEM_RESTART)) {
                assertFalse(effective(sdk, special, o))
            }
            // Type location accepté (app à l'écran, Renforcé, exemption) : accès accordé.
            assertTrue(effective(sdk, special or location, Origin.APP))
            assertTrue(effective(sdk, special or location, Origin.BOOT, deviceOwner = true))
            assertTrue(effective(sdk, special or location, Origin.SYSTEM_RESTART))
            // Position « toujours » : accès même sans le type.
            assertTrue(effective(sdk, special, Origin.BOOT, bg = true))
        }
    }

    @Test fun android11To13LocationTypeFromBackgroundGivesNoAccess() {
        for (sdk in 30..33) {
            // Le type location est ACCEPTÉ en arrière-plan, mais sans accès à la position.
            for (o in listOf(Origin.BOOT, Origin.UPDATE, Origin.WATCHDOG, Origin.SYSTEM_RESTART)) {
                assertFalse(effective(sdk, location, o))
            }
            // Exemptions : app à l'écran au démarrage, Renforcé, position « toujours ».
            assertTrue(effective(sdk, location, Origin.APP))
            assertTrue(effective(sdk, location, Origin.BOOT, deviceOwner = true))
            assertTrue(effective(sdk, 0, Origin.BOOT, bg = true))
            // Sans le type, pas d'accès (sauf « toujours »).
            assertFalse(effective(sdk, 0, Origin.APP))
            // Accès acquis pendant cette vie du service : une relance en arrière-plan ne le retire pas…
            assertTrue(effective(sdk, location, Origin.WATCHDOG, was = true))
            // … sauf si le type a disparu.
            assertFalse(effective(sdk, 0, Origin.WATCHDOG, was = true))
        }
    }

    @Test fun android10LocationTypeGivesAccessFromAnywhere() {
        assertTrue(effective(29, location, Origin.BOOT))
        assertTrue(effective(29, location, Origin.SYSTEM_RESTART))
        assertFalse(effective(29, 0, Origin.BOOT))
    }

    @Test fun android8And9NeedOnlyThePermission() {
        for (sdk in 26..28) {
            assertTrue(effective(sdk, 0, Origin.BOOT))
            assertFalse(effective(sdk, 0, Origin.APP, perm = false))
        }
    }

    @Test fun noPermissionNoAccessOnAnyVersion() {
        for (sdk in 26..35) for (o in Origin.entries) {
            assertFalse(effective(sdk, special or location, o, deviceOwner = true, perm = false, bg = true, was = true))
        }
    }

    @Test fun startFromBootAndUpdateIsAllowedOnEveryVersion() {
        for (sdk in 26..35) {
            assertTrue(FgsPolicy.backgroundStartAllowed(sdk, Origin.BOOT, false, false, false))
            assertTrue(FgsPolicy.backgroundStartAllowed(sdk, Origin.UPDATE, false, false, false))
            assertTrue(FgsPolicy.backgroundStartAllowed(sdk, Origin.APP, false, false, false))
        }
    }

    @Test fun backgroundRestartNeedsAnExemptionSinceAndroid12() {
        // Android 8 à 11 : libre.
        for (sdk in 26..30) assertTrue(FgsPolicy.backgroundStartAllowed(sdk, Origin.WATCHDOG, false, false, false))
        // Android 12+ : refusé sans exemption.
        for (sdk in 31..35) {
            assertFalse(FgsPolicy.backgroundStartAllowed(sdk, Origin.WATCHDOG, false, false, false))
            assertFalse(FgsPolicy.backgroundStartAllowed(sdk, Origin.SYSTEM_RESTART, false, false, false))
            assertTrue(FgsPolicy.backgroundStartAllowed(sdk, Origin.WATCHDOG, deviceOwner = true, batteryUnrestricted = false, overlayGranted = false))
            assertTrue(FgsPolicy.backgroundStartAllowed(sdk, Origin.WATCHDOG, deviceOwner = false, batteryUnrestricted = true, overlayGranted = false))
        }
        // « Superposition » : exemption jusqu'à Android 14, plus sous Android 15.
        assertTrue(FgsPolicy.backgroundStartAllowed(34, Origin.WATCHDOG, false, false, overlayGranted = true))
        assertFalse(FgsPolicy.backgroundStartAllowed(35, Origin.WATCHDOG, false, false, overlayGranted = true))
        assertFalse(FgsPolicy.autoRestartReliable(35, deviceOwner = false, batteryUnrestricted = false, overlayGranted = true))
        assertTrue(FgsPolicy.autoRestartReliable(35, deviceOwner = false, batteryUnrestricted = true, overlayGranted = false))
    }

    @Test fun stateAfterARestartAttempt() {
        assertEquals(State.ACTIVE, FgsPolicy.stateAfterAttempt(startAccepted = true, foregroundAfterWait = true, previous = State.START_REFUSED))
        assertEquals(State.START_REFUSED, FgsPolicy.stateAfterAttempt(false, false, null))
        assertEquals(State.START_REFUSED, FgsPolicy.stateAfterAttempt(false, false, State.STOPPED))
        // La limite de durée d'Android garde sa raison tant que l'arrêt dure.
        assertEquals(State.TIMED_OUT, FgsPolicy.stateAfterAttempt(false, false, State.TIMED_OUT))
        assertEquals(State.TIMED_OUT, FgsPolicy.stateAfterAttempt(true, false, State.TIMED_OUT))
        assertEquals(State.STOPPED, FgsPolicy.stateAfterAttempt(true, false, null))
        assertEquals(State.STOPPED, FgsPolicy.stateAfterAttempt(true, false, State.ACTIVE))
    }

    @Test fun parentIsToldOnEveryChangeAndRemindedEverySixHours() {
        val h = 3_600_000L
        // Premier arrêt : signalé tout de suite.
        assertTrue(FgsPolicy.shouldReport(State.START_REFUSED, null, 0, 10 * h))
        // Même arrêt, 1 h plus tard : pas de rappel ; 6 h plus tard : rappel.
        assertFalse(FgsPolicy.shouldReport(State.START_REFUSED, State.START_REFUSED, 10 * h, 11 * h))
        assertTrue(FgsPolicy.shouldReport(State.START_REFUSED, State.START_REFUSED, 10 * h, 16 * h))
        // Horloge reculée : on ne reste pas muet.
        assertTrue(FgsPolicy.shouldReport(State.STOPPED, State.STOPPED, 10 * h, 9 * h))
        // Reprise : signalée une fois, puis plus rien.
        assertTrue(FgsPolicy.shouldReport(State.ACTIVE, State.START_REFUSED, 10 * h, 10 * h + 1))
        assertFalse(FgsPolicy.shouldReport(State.ACTIVE, State.ACTIVE, 10 * h, 30 * h))
        // Jamais arrêté : rien à signaler.
        assertFalse(FgsPolicy.shouldReport(State.ACTIVE, null, 0, 10 * h))
    }

    @Test fun wireValuesMatchTheServerConstraint() {
        // device_status.supervision_state (migration 0034).
        assertEquals(listOf("active", "start_refused", "timed_out", "stopped"), State.entries.map { it.wire })
        assertEquals(State.TIMED_OUT, State.fromWire("timed_out"))
        assertEquals(null, State.fromWire("inconnu"))
        assertEquals(Origin.BOOT, Origin.fromWire("boot"))
        assertEquals(Origin.SYSTEM_RESTART, Origin.fromWire(null))
    }

    // --- Tour 3 (T6, T3) ---

    @Test fun originIsNeverAppWhenTheAppIsNotOnScreen() {
        // Démarrage demandé « app » (fin d'appairage) mais écran quitté entre-temps.
        assertEquals(Origin.SYSTEM_RESTART, FgsPolicy.originFor(appOnScreen = false, wire = "app"))
        assertEquals(Origin.APP, FgsPolicy.originFor(appOnScreen = true, wire = "restart"))
        assertEquals(Origin.BOOT, FgsPolicy.originFor(appOnScreen = false, wire = "boot"))
        assertEquals(Origin.SYSTEM_RESTART, FgsPolicy.originFor(appOnScreen = false, wire = null))
    }

    @Test fun android11To13LocationIsNotEffectiveAfterABackgroundStart() {
        // Le type location est accepté en arrière-plan mais Android ne donne pas l'accès.
        for (sdk in 30..33) {
            assertFalse(
                "sdk $sdk",
                FgsPolicy.locationEffective(
                    sdk = sdk, obtainedType = FgsPolicy.TYPE_LOCATION, origin = Origin.SYSTEM_RESTART,
                    deviceOwner = false, hasLocationPermission = true, hasBackgroundLocation = false, wasEffective = false,
                ),
            )
        }
    }

    @Test fun stoppedNoticePromisesLockingOnlyWithAnActiveDeviceAdmin() {
        assertEquals(FgsPolicy.StoppedNotice.CAN_LOCK, FgsPolicy.stoppedNotice(true))
        assertEquals(FgsPolicy.StoppedNotice.DEFAULT, FgsPolicy.stoppedNotice(false))
        assertEquals(FgsPolicy.StoppedNotice.DEFAULT, FgsPolicy.stoppedNotice(null))
    }
}
