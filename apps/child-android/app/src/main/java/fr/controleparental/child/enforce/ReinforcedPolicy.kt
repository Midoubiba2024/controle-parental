package fr.controleparental.child.enforce

import android.os.Build
import android.os.UserManager
import fr.controleparental.child.BuildConfig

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
     *
     * Le verrou des options développeur coupe adb : seule la variante d'essai « e2e » (jamais
     * livrée) s'en passe, sinon le banc ne pourrait plus observer ni le verrou ni sa levée.
     */
    fun systemLockRestrictions(sdkInt: Int, buildType: String = BuildConfig.BUILD_TYPE): List<String> = buildList {
        // Heure & comptes : empêche de contourner les horaires ou limites.
        add(UserManager.DISALLOW_CONFIG_DATE_TIME)
        add(UserManager.DISALLOW_MODIFY_ACCOUNTS)
        // Anti-contournement du contrôle parental : ajout d'utilisateur et VPN.
        // Le mode sans échec et la remise à zéro restent des voies de secours hors ligne.
        add(UserManager.DISALLOW_ADD_USER)
        add(UserManager.DISALLOW_CONFIG_VPN)
        // Options développeur (ADB) : API 28+.
        if (sdkInt >= Build.VERSION_CODES.P && buildType != "e2e") add(UserManager.DISALLOW_DEBUGGING_FEATURES)
        // DNS privé : empêche de contourner le filtrage web DNS local (API 29+).
        if (sdkInt >= Build.VERSION_CODES.Q) add(UserManager.DISALLOW_CONFIG_PRIVATE_DNS)
    }

    /**
     * Restrictions STRICTEMENT INTERDITES : ne jamais entraver le 112, la téléphonie,
     * le réseau ni les voies de secours hors ligne (mode sans échec, remise à zéro).
     * Elles sont aussi levées sur les appareils venant d'une version précédente.
     */
    val FORBIDDEN_RESTRICTIONS: Set<String> = setOf(
        UserManager.DISALLOW_OUTGOING_CALLS,
        UserManager.DISALLOW_SMS,
        UserManager.DISALLOW_CONFIG_WIFI,
        UserManager.DISALLOW_CONFIG_MOBILE_NETWORKS,
        UserManager.DISALLOW_AIRPLANE_MODE,
        UserManager.DISALLOW_SAFE_BOOT,
        UserManager.DISALLOW_FACTORY_RESET,
    )

    /** La désinstallation de l'appli enfant est bloquée tant que l'appareil est appairé en propriétaire. */
    fun shouldBlockUninstall(enrolled: Boolean, isDeviceOwner: Boolean): Boolean = enrolled && isDeviceOwner

    /** Android 11+ : seule notre appli est protégée contre l'arrêt forcé et l'effacement de ses données. */
    fun userControlPackages(self: String, enabled: Boolean): List<String> = if (enabled) listOf(self) else emptyList()
}
