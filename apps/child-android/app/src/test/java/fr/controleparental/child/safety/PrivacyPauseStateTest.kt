package fr.controleparental.child.safety

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pause de confidentialité (K8) : rien n'est analysé PENDANT la pause, dès l'instant où
 * l'ado la pose, même si l'instantané de l'écouteur (rafraîchi toutes les 2 minutes) ne
 * le sait pas encore (défaut S11.5 du téléphone virtuel).
 */
class PrivacyPauseStateTest {

    @After fun oublierLaPause() = PrivacyPauseState.forget()

    @Test fun sansEtatConnuLInstantaneDecide() {
        assertFalse(PrivacyPauseState.isActive(snapshot = false))
        assertTrue(PrivacyPauseState.isActive(snapshot = true))
    }

    @Test fun pausePoseeParLAdoAucuneAnalyseMemeAvecUnInstantanePerime() {
        assertTrue(PrivacyPauseState.allowsAnalysis(sameEnrollment = true, synced = true, active = true, pausedSnapshot = false))
        PrivacyPauseState.update(true)
        assertTrue(PrivacyPauseState.isActive(snapshot = false))
        assertFalse(PrivacyPauseState.allowsAnalysis(sameEnrollment = true, synced = true, active = true, pausedSnapshot = false))
    }

    @Test fun pauseLeveeLAnalyseReprendSansAttendreLInstantane() {
        PrivacyPauseState.update(true)
        PrivacyPauseState.update(false)
        assertFalse(PrivacyPauseState.isActive(snapshot = true))
        assertTrue(PrivacyPauseState.allowsAnalysis(sameEnrollment = true, synced = true, active = true, pausedSnapshot = true))
    }

    @Test fun uneRelectureCommenceeAvantLaPauseNeLEcrasePas() {
        val repere = PrivacyPauseState.version()
        assertTrue(PrivacyPauseState.unchangedSince(repere))
        PrivacyPauseState.update(true)   // l'ado pose sa pause pendant la relecture du serveur
        assertFalse(PrivacyPauseState.unchangedSince(repere))
    }

    @Test fun lEcranSuitLeMemeEtatQueLEcouteur() {
        assertNull("rien de connu", PrivacyPauseState.state.value)
        PrivacyPauseState.update(true)
        assertEquals(true, PrivacyPauseState.state.value)
        PrivacyPauseState.update(false)
        assertEquals(false, PrivacyPauseState.state.value)
        PrivacyPauseState.forget()
        assertNull("désenrôlement", PrivacyPauseState.state.value)
    }

    @Test fun desenrolementLInstantaneRedevientLaSeuleSource() {
        PrivacyPauseState.update(false)
        PrivacyPauseState.forget()
        assertTrue(PrivacyPauseState.isActive(snapshot = true))
    }

    @Test fun lesAutresGardesRestentExigees() {
        PrivacyPauseState.update(false)
        assertFalse(PrivacyPauseState.allowsAnalysis(sameEnrollment = false, synced = true, active = true, pausedSnapshot = false))
        assertFalse(PrivacyPauseState.allowsAnalysis(sameEnrollment = true, synced = false, active = true, pausedSnapshot = false))
        assertFalse(PrivacyPauseState.allowsAnalysis(sameEnrollment = true, synced = true, active = false, pausedSnapshot = false))
    }
}
