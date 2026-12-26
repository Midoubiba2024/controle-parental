package fr.controleparental.child.enforce

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import fr.controleparental.child.data.AppMeta

/**
 * LOT 13a — Résolution Android des composants exemptés (voir [SystemExemptions]
 * pour la règle, pure et testée) : composeur par défaut et du système, lanceur par
 * défaut, lanceurs du système, gestionnaires SYSTÈME de l'aide d'urgence (écran
 * SOS, composeur d'urgence, assistance d'urgence). Résultat gardé une minute.
 *
 * Visibilité des paquets (Android 11+) : chaque résolution exige l'entrée
 * <queries> correspondante du manifeste (MAIN + HOME, LAUNCH_EMERGENCY,
 * EMERGENCY_ASSISTANCE, EmergencyDialer.DIAL) — sans elle la liste serait vide.
 * Seules les applis SYSTÈME sont retenues (MATCH_SYSTEM_ONLY) : une appli
 * installée par l'enfant ne peut pas se déclarer « urgence ».
 */
class SystemPackages(private val context: Context) {

    private val pm = context.packageManager

    @Volatile private var cached: SystemExemptions? = null
    @Volatile private var cachedNotScreenTime: Set<String> = setOf(context.packageName)
    @Volatile private var cachedHomeForButton: String? = null
    @Volatile private var cachedHomes: Set<String> = emptySet()
    @Volatile private var cachedThirdPartyHome: String? = null
    @Volatile private var cachedAt = 0L

    fun exemptions(): SystemExemptions {
        refreshIfStale()
        return cached ?: SystemExemptions.build(context.packageName, null, null, null, emptySet())
    }

    /** Paquets dont le temps n'est pas du temps d'écran (accueil système, interface système, nous). */
    fun notScreenTime(): Set<String> {
        refreshIfStale()
        return cachedNotScreenTime
    }

    /** Écran d'accueil, système ou tiers : toujours seul à l'écran ([ForegroundTracker]). */
    fun isHome(pkg: String): Boolean {
        refreshIfStale()
        return pkg in cachedHomes
    }

    /** Lanceur SYSTÈME visé par le bouton « Retour à l'accueil » (null = laisser Android choisir). */
    fun homeForButton(): String? {
        refreshIfStale()
        return cachedHomeForButton
    }

    /**
     * L'appareil peut-il passer un appel téléphonique (tablettes sans téléphonie) ?
     * Sert UNIQUEMENT au libellé du bouton d'urgence (le composeur est toujours
     * tenté). `isVoiceCapable` d'abord : sur les téléphones d'avant 2024 mis à
     * jour, FEATURE_TELEPHONY_CALLING peut manquer alors que l'appareil appelle.
     */
    fun canPlaceCalls(): Boolean {
        val voice = runCatching {
            (context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager).isVoiceCapable
        }.getOrNull()
        val feature = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_CALLING)
            } else {
                pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)
            }
        }.getOrNull()
        if (voice == null && feature == null) return true   // en cas de doute : on propose l'appel
        return voice == true || feature == true
    }

    /** Lanceur par défaut quand il n'est PAS livré avec le système (null sinon). */
    fun thirdPartyHome(): String? {
        refreshIfStale()
        return cachedThirdPartyHome
    }

    /** L'appli a-t-elle une icône de lancement ? */
    fun isLaunchable(pkg: String): Boolean =
        runCatching { pm.getLaunchIntentForPackage(pkg) != null }.getOrDefault(false)

    /** Appli livrée avec le système (jamais une « nouvelle appli » installée par l'enfant). */
    fun isSystemApp(pkg: String): Boolean =
        runCatching { AppMeta.isSystem(pm.getApplicationInfo(pkg, 0)) }.getOrDefault(false)

    @Suppress("DEPRECATION")
    private fun systemHandlers(intent: Intent): Set<String> = runCatching {
        pm.queryIntentActivities(intent, PackageManager.MATCH_SYSTEM_ONLY)
            .mapNotNull { it.activityInfo?.packageName }.toSet()
    }.getOrDefault(emptySet())

    private fun refreshIfStale() {
        val now = SystemClock.elapsedRealtime()
        if (cached != null && now - cachedAt < TTL_MS) return
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        @Suppress("DEPRECATION")
        val defaultHome = runCatching {
            pm.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        }.getOrNull()
        val systemHomes = systemHandlers(home)
        val emergencyHandlers = EMERGENCY_ACTIONS.flatMapTo(HashSet()) { systemHandlers(Intent(it)) }
        val telecom = runCatching { context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager }.getOrNull()
        val defaultDialer = runCatching { telecom?.defaultDialerPackage }.getOrNull()
        val systemDialer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching { telecom?.systemDialerPackage }.getOrNull()
        } else null
        cached = SystemExemptions.build(
            context.packageName, defaultDialer, systemDialer, defaultHome, systemHomes, emergencyHandlers,
        )
        cachedNotScreenTime = SystemExemptions.notScreenTime(context.packageName, systemHomes)
        cachedHomeForButton = SystemExemptions.homeForButton(defaultHome, systemHomes)
        cachedHomes = SystemExemptions.systemHomes(systemHomes) + setOfNotNull(SystemExemptions.thirdPartyHome(defaultHome, systemHomes))
        cachedThirdPartyHome = SystemExemptions.thirdPartyHome(defaultHome, systemHomes)
        cachedAt = now
    }

    private companion object {
        const val TTL_MS = 60_000L

        /**
         * Actions des écrans d'urgence du système : écran SOS (geste des 5 appuis,
         * déclenché par l'interface système), assistance d'urgence
         * (TelephonyManager.ACTION_EMERGENCY_ASSISTANCE) et composeur d'urgence.
         */
        val EMERGENCY_ACTIONS = listOf(
            "com.android.systemui.action.LAUNCH_EMERGENCY",
            "android.telephony.action.EMERGENCY_ASSISTANCE",
            "com.android.phone.EmergencyDialer.DIAL",
        )
    }
}
