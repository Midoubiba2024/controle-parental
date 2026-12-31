package fr.controleparental.child.enforce

/** Séquence unique de pose et de levée des protections de base du mode Renforcé. */
object ReinforcedProtectionPlan {

    interface Target {
        fun clearForbiddenRestrictions()
        fun setUninstallProtection(enabled: Boolean)
        fun setUserControlProtection(enabled: Boolean)
        fun setAlwaysOnVpn(enabled: Boolean)
        fun setSystemSettingsLock(enabled: Boolean)
    }

    fun apply(target: Target, enrolled: Boolean, isDeviceOwner: Boolean, settingsLocked: Boolean, filterDesired: Boolean) {
        if (!isDeviceOwner) return
        target.clearForbiddenRestrictions()
        val protect = ReinforcedPolicy.shouldBlockUninstall(enrolled, isDeviceOwner)
        target.setUninstallProtection(protect)
        target.setUserControlProtection(protect)
        target.setAlwaysOnVpn(protect && filterDesired)
        target.setSystemSettingsLock(protect && settingsLocked)
    }

    fun release(target: Target, isDeviceOwner: Boolean) {
        if (!isDeviceOwner) return
        target.clearForbiddenRestrictions()
        target.setSystemSettingsLock(false)
        target.setUninstallProtection(false)
        target.setUserControlProtection(false)
        target.setAlwaysOnVpn(false)
    }
}
