package fr.controleparental.child.enforce

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReinforcedProtectionPlanTest {

    private class FakeTarget : ReinforcedProtectionPlan.Target {
        val events = mutableListOf<String>()
        var uninstall = false
        var userControl = false
        var alwaysOn = false
        var settings = false
        var forbiddenCleared = 0

        override fun clearForbiddenRestrictions() {
            forbiddenCleared++
            events += "voies_de_secours_liberees"
        }

        override fun setUninstallProtection(enabled: Boolean) {
            uninstall = enabled
            events += "desinstallation_$enabled"
        }

        override fun setUserControlProtection(enabled: Boolean) {
            userControl = enabled
            events += "controle_$enabled"
        }

        override fun setAlwaysOnVpn(enabled: Boolean) {
            alwaysOn = enabled
            events += "vpn_$enabled"
        }

        override fun setSystemSettingsLock(enabled: Boolean) {
            settings = enabled
            events += "reglages_$enabled"
        }
    }

    @Test
    fun `activation pose toutes les protections et lève les anciennes restrictions`() {
        val target = FakeTarget()
        ReinforcedProtectionPlan.apply(target, enrolled = true, isDeviceOwner = true, settingsLocked = true)

        assertTrue(target.uninstall)
        assertTrue(target.userControl)
        assertTrue(target.alwaysOn)
        assertTrue(target.settings)
        assertEquals(1, target.forbiddenCleared)
        assertEquals("voies_de_secours_liberees", target.events.first())
    }

    @Test
    fun `retrait lève toutes les protections même si les réglages étaient verrouillés`() {
        val target = FakeTarget()
        ReinforcedProtectionPlan.apply(target, enrolled = true, isDeviceOwner = true, settingsLocked = true)
        target.events.clear()

        ReinforcedProtectionPlan.release(target, isDeviceOwner = true)

        assertFalse(target.uninstall)
        assertFalse(target.userControl)
        assertFalse(target.alwaysOn)
        assertFalse(target.settings)
        assertEquals(2, target.forbiddenCleared)
        assertEquals(
            listOf(
                "voies_de_secours_liberees", "reglages_false", "desinstallation_false",
                "controle_false", "vpn_false",
            ),
            target.events,
        )
    }

    @Test
    fun `aucune protection n'est posée sans statut propriétaire réel`() {
        val target = FakeTarget()
        ReinforcedProtectionPlan.apply(target, enrolled = true, isDeviceOwner = false, settingsLocked = true)
        ReinforcedProtectionPlan.release(target, isDeviceOwner = false)
        assertTrue(target.events.isEmpty())
    }
}
