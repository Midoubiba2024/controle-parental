package fr.controleparental.child.service

import fr.controleparental.child.service.AdminRemovalPolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 13d (S4) — retrait de l'administrateur de l'appareil : le parent est prévenu. */
class AdminRemovalPolicyTest {

    @Test fun removalIsReportedAsFalseAlthoughAndroidStillSaysActive() {
        // onDisabled est appelé AVANT la désactivation : la lecture dirait encore « actif ».
        assertEquals(false, AdminRemovalPolicy.overrideOnDisabled(isDeviceOwner = false))
        // Propriétaire de l'appareil : il reste administrateur, on envoie la valeur lue.
        assertNull(AdminRemovalPolicy.overrideOnDisabled(isDeviceOwner = true))
    }

    @Test fun unsentRemovalIsRemembered() {
        assertTrue(AdminRemovalPolicy.pendingAfterDisabled(isDeviceOwner = false, sent = false))
        assertFalse(AdminRemovalPolicy.pendingAfterDisabled(isDeviceOwner = false, sent = true))
        assertFalse(AdminRemovalPolicy.pendingAfterDisabled(isDeviceOwner = true, sent = false))
    }

    @Test fun watchdogResendsUntilSentOrReactivated() {
        assertEquals(Action.NONE, AdminRemovalPolicy.watchdogAction(pending = false, adminActiveNow = false))
        assertEquals(Action.NONE, AdminRemovalPolicy.watchdogAction(pending = false, adminActiveNow = true))
        // Toujours retiré : on renvoie « false ».
        assertEquals(Action.RESEND, AdminRemovalPolicy.watchdogAction(pending = true, adminActiveNow = false))
        // Réactivé entre-temps (onEnabled a signalé « true ») : on oublie.
        assertEquals(Action.CLEAR, AdminRemovalPolicy.watchdogAction(pending = true, adminActiveNow = true))
        // État illisible : on attend le prochain passage.
        assertEquals(Action.NONE, AdminRemovalPolicy.watchdogAction(pending = true, adminActiveNow = null))
    }
}
