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
            for (visible in listOf(true, false)) for (perm in listOf(true, false)) for (bg in listOf(true, false)) {
                val attempts = FgsPolicy.typeAttempts(sdk, visible, perm, bg)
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

    @Test fun bootOnAndroid15WithoutBackgroundLocationNeverAsksForLocationType() {
        // Démarrage depuis BOOT_COMPLETED : l'app n'est pas à l'écran.
        assertEquals(listOf(special), FgsPolicy.typeAttempts(35, appVisible = false, hasLocationPermission = true, hasBackgroundLocation = false))
        assertEquals(listOf(special), FgsPolicy.typeAttempts(34, appVisible = false, hasLocationPermission = true, hasBackgroundLocation = false))
    }

    @Test fun bootWithBackgroundLocationAddsLocationThenFallsBack() {
        assertEquals(listOf(special or location, special), FgsPolicy.typeAttempts(35, false, true, true))
    }

    @Test fun appOnScreenAddsLocationWhenPermissionGranted() {
        assertEquals(listOf(special or location, special), FgsPolicy.typeAttempts(35, true, true, false))
        assertEquals(listOf(special), FgsPolicy.typeAttempts(35, true, false, false))
        // Position « toujours » sans la permission de base : incohérent → pas de type location.
        assertEquals(listOf(special), FgsPolicy.typeAttempts(35, true, false, true))
    }

    @Test fun olderAndroidVersions() {
        // Android 8 et 9 : pas de type.
        assertEquals(listOf(0), FgsPolicy.typeAttempts(26, true, true, true))
        assertEquals(listOf(0), FgsPolicy.typeAttempts(28, false, true, false))
        // Android 10 : type location dès que la permission est accordée.
        assertEquals(listOf(location, 0), FgsPolicy.typeAttempts(29, false, true, false))
        // Android 11 à 13 : specialUse n'existe pas ; location si à l'écran ou « toujours ».
        assertEquals(listOf(0), FgsPolicy.typeAttempts(30, false, true, false))
        assertEquals(listOf(location, 0), FgsPolicy.typeAttempts(33, true, true, false))
        assertEquals(listOf(location, 0), FgsPolicy.typeAttempts(31, false, true, true))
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
}
