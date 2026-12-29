package fr.controleparental.child.enforce

import android.os.Build
import android.os.UserManager

/**
 * Contrôle renforcé (Device Owner) — logique PURE testée sur JVM (ReinforcedPolicyTest).
 *
 * Centralise la liste des restrictions système anti-contournement, la protection contre la
 * désinstallation et l'invariant de sécurité : les appels d'urgence (112), les SMS et la
 * connectivité réseau (Wi-Fi / mobile) ne sont JAMAIS restreints (docs/02-CONFORMITE.md).
 */
object ReinforcedPolicy {

    /**
     * Restrictions appliquées quand le parent active le verrouillage des réglages système
     * (`lock_system_settings`) sur un appareil en mode Renforcé (propriétaire de l'appareil),
     * et levées intégralement à la désactivation ou au désenrôlement.
     */
    fun systemLockRestrictions(sdkInt: Int): List<String> = buildList {
        // Heure & comptes : empêche de contourner les horaires ou limites.
        add(UserManager.DISALLOW_CONFIG_DATE_TIME)
        add(UserManager.DISALLOW_MODIFY_ACCOUNTS)
        // Anti-contournement du contrôle parental : mode sans échec, réinitialisation, invité, VPN.
        add(UserManager.DISALLOW_SAFE_BOOT)
        add(UserManager.DISALLOW_FACTORY_RESET)
        add(UserManager.DISALLOW_ADD_USER)
        add(UserManager.DISALLOW_CONFIG_VPN)
        // Options développeur (ADB) : API 28+.
        if (sdkInt >= Build.VERSION_CODES.P) add(UserManager.DISALLOW_DEBUGGING_FEATURES)
        // DNS privé : empêche de contourner le filtrage web DNS local (API 29+).
        if (sdkInt >= Build.VERSION_CODES.Q) add(UserManager.DISALLOW_CONFIG_PRIVATE_DNS)
    }

    /**
     * Restrictions STRICTEMENT INTERDITES : ne jamais entraver le 112, la téléphonie ou le réseau.
     * Vérifié par ReinforcedPolicyTest.
     */
    val FORBIDDEN_RESTRICTIONS: Set<String> = setOf(
        UserManager.DISALLOW_OUTGOING_CALLS,
        UserManager.DISALLOW_SMS,
        UserManager.DISALLOW_CONFIG_WIFI,
        UserManager.DISALLOW_CONFIG_MOBILE_NETWORKS,
        UserManager.DISALLOW_AIRPLANE_MODE,
    )

    /** La désinstallation de l'appli enfant est bloquée tant que l'appareil est appairé en propriétaire. */
    fun shouldBlockUninstall(enrolled: Boolean, isDeviceOwner: Boolean): Boolean = enrolled && isDeviceOwner
}
