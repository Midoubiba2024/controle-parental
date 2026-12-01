package fr.controleparental.child.location

import fr.controleparental.child.location.LocationAccess.Access
import fr.controleparental.child.location.LocationAccess.SosNotice
import fr.controleparental.child.service.FgsPolicy
import fr.controleparental.child.service.FgsPolicy.Origin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * LOT 13d (S5) — accès à la position selon l'état du service et de l'app
 * (docs/15-LOT13-FIABILITE.md §1.3).
 */
class LocationAccessTest {

    @Test fun classify() {
        // Aucune autorisation : rien d'autre ne compte.
        assertEquals(Access.NO_PERMISSION, LocationAccess.classify(false, hasBackground = true, appVisibleNow = true, fgsLocationEffective = true))
        // Position « toujours », app à l'écran, ou service avec accès effectif : OK.
        assertEquals(Access.OK, LocationAccess.classify(true, hasBackground = true, appVisibleNow = false, fgsLocationEffective = false))
        assertEquals(Access.OK, LocationAccess.classify(true, hasBackground = false, appVisibleNow = true, fgsLocationEffective = false))
        assertEquals(Access.OK, LocationAccess.classify(true, hasBackground = false, appVisibleNow = false, fgsLocationEffective = true))
        // « Pendant l'utilisation », app fermée, service sans accès : il faut ouvrir l'app.
        assertEquals(Access.NEEDS_APP_OPEN, LocationAccess.classify(true, hasBackground = false, appVisibleNow = false, fgsLocationEffective = false))
    }

    @Test fun checkInIsNotAttemptedWhenItCannotWork() {
        assertNull(LocationAccess.checkInBlocked(Access.OK))
        assertEquals(CheckInResult.NO_PERMISSION, LocationAccess.checkInBlocked(Access.NO_PERMISSION))
        // Plus de « localisation impossible » à tort : la vraie raison.
        assertEquals(CheckInResult.NEEDS_APP_OPEN, LocationAccess.checkInBlocked(Access.NEEDS_APP_OPEN))
    }

    @Test fun afterARebootOnAndroid15WithWhileInUseOnlyLocateSaysOpenTheApp() {
        // Redémarrage : location essayé d'abord, refusé (SecurityException) → specialUse seul.
        val attempts = FgsPolicy.typeAttempts(35, hasLocationPermission = true)
        val obtained = attempts.last()
        val effective = FgsPolicy.locationEffective(35, obtained, Origin.BOOT, deviceOwner = false,
            hasLocationPermission = true, hasBackgroundLocation = false, wasEffective = false)
        val access = LocationAccess.classify(true, hasBackground = false, appVisibleNow = false, fgsLocationEffective = effective)
        assertEquals(Access.NEEDS_APP_OPEN, access)
        assertEquals(CheckInResult.NEEDS_APP_OPEN, LocationAccess.checkInBlocked(access))

        // L'enfant ouvre l'app : relance à l'écran, location accepté ; l'accès reste une fois l'app refermée.
        val reopened = FgsPolicy.locationEffective(35, attempts.first(), FgsPolicy.originFor(true, "app"), false,
            hasLocationPermission = true, hasBackgroundLocation = false, wasEffective = effective)
        assertEquals(Access.OK, LocationAccess.classify(true, hasBackground = false, appVisibleNow = false, fgsLocationEffective = reopened))
    }

    @Test fun afterARebootInReinforcedModeLocationWorks() {
        // Propriétaire de l'appareil : location accepté même au redémarrage.
        for ((sdk, obtained) in listOf(33 to FgsPolicy.TYPE_LOCATION, 35 to (FgsPolicy.TYPE_SPECIAL_USE or FgsPolicy.TYPE_LOCATION))) {
            val effective = FgsPolicy.locationEffective(sdk, obtained, Origin.BOOT, deviceOwner = true,
                hasLocationPermission = true, hasBackgroundLocation = false, wasEffective = false)
            assertEquals(Access.OK, LocationAccess.classify(true, false, false, effective))
        }
    }

    @Test fun androidElevenToThirteenRebootNeedsTheAppEvenWithTheLocationType() {
        // Le type location est accepté depuis l'arrière-plan, mais la position est refusée.
        val effective = FgsPolicy.locationEffective(31, FgsPolicy.TYPE_LOCATION, Origin.BOOT, deviceOwner = false,
            hasLocationPermission = true, hasBackgroundLocation = false, wasEffective = false)
        assertEquals(Access.NEEDS_APP_OPEN, LocationAccess.classify(true, false, false, effective))
    }

    @Test fun sosNoticeIsShownOncePerEpisodeAndWithdrawnWhenItIsNoLongerTrue() {
        // SOS repris sans accès : on le dit à l'enfant…
        assertEquals(SosNotice.SHOW, LocationAccess.sosNotice(Access.NEEDS_APP_OPEN, episode = "a", noticedEpisode = null, shown = false))
        assertEquals(SosNotice.SHOW, LocationAccess.sosNotice(Access.NO_PERMISSION, "a", null, false))
        // … une seule fois par épisode.
        assertEquals(SosNotice.NONE, LocationAccess.sosNotice(Access.NEEDS_APP_OPEN, "a", "a", shown = true))
        assertEquals(SosNotice.NONE, LocationAccess.sosNotice(Access.NEEDS_APP_OPEN, "a", "a", shown = false))
        // Nouvel épisode : nouvel avis.
        assertEquals(SosNotice.SHOW, LocationAccess.sosNotice(Access.NEEDS_APP_OPEN, "b", "a", shown = false))
        // L'accès revient (app ouverte) ou le SOS n'est plus diffusé : l'avis est retiré.
        assertEquals(SosNotice.CANCEL, LocationAccess.sosNotice(Access.OK, "a", "a", shown = true))
        assertEquals(SosNotice.CANCEL, LocationAccess.sosNotice(null, null, "a", shown = true))
        // Rien d'affiché : rien à faire.
        assertEquals(SosNotice.NONE, LocationAccess.sosNotice(Access.OK, "a", null, shown = false))
        assertEquals(SosNotice.NONE, LocationAccess.sosNotice(null, null, null, shown = false))
    }
}
