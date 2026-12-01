package fr.controleparental.child.enforce

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.telecom.TelecomManager
import fr.controleparental.child.data.AppMeta

/**
 * LOT 13a — Résolution Android des composants exemptés (voir [SystemExemptions]
 * pour la règle, pure et testée) : composeur par défaut, lanceur par défaut,
 * lanceurs du système. Résultat gardé une minute (le lanceur ou le composeur par
 * défaut changent rarement).
 *
 * Visibilité des paquets (Android 11+) : la résolution de l'écran d'accueil exige
 * l'entrée <queries> « MAIN + HOME » du manifeste.
 */
class SystemPackages(private val context: Context) {

    private val pm = context.packageManager

    @Volatile private var cached: SystemExemptions? = null
    @Volatile private var cachedNotScreenTime: Set<String> = setOf(context.packageName)
    @Volatile private var cachedAt = 0L

    fun exemptions(): SystemExemptions {
        refreshIfStale()
        return cached ?: SystemExemptions.build(context.packageName, null, null, null, emptySet())
    }

    /** Paquets dont le temps n'est pas du temps d'écran (accueil, interface système, nous). */
    fun notScreenTime(): Set<String> {
        refreshIfStale()
        return cachedNotScreenTime
    }

    /** L'appli a-t-elle une icône de lancement ? */
    fun isLaunchable(pkg: String): Boolean =
        runCatching { pm.getLaunchIntentForPackage(pkg) != null }.getOrDefault(false)

    /** Appli livrée avec le système (jamais une « nouvelle appli » installée par l'enfant). */
    fun isSystemApp(pkg: String): Boolean =
        runCatching { AppMeta.isSystem(pm.getApplicationInfo(pkg, 0)) }.getOrDefault(false)

    private fun refreshIfStale() {
        val now = SystemClock.elapsedRealtime()
        if (cached != null && now - cachedAt < TTL_MS) return
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        @Suppress("DEPRECATION")
        val defaultHome = runCatching {
            pm.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        }.getOrNull()
        @Suppress("DEPRECATION")
        val systemHomes = runCatching {
            pm.queryIntentActivities(home, PackageManager.MATCH_SYSTEM_ONLY).mapNotNull { it.activityInfo?.packageName }.toSet()
        }.getOrDefault(emptySet())
        val telecom = runCatching { context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager }.getOrNull()
        val defaultDialer = runCatching { telecom?.defaultDialerPackage }.getOrNull()
        val systemDialer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching { telecom?.systemDialerPackage }.getOrNull()
        } else null
        cached = SystemExemptions.build(context.packageName, defaultDialer, systemDialer, defaultHome, systemHomes)
        cachedNotScreenTime = SystemExemptions.notScreenTime(context.packageName, defaultHome, systemHomes)
        cachedAt = now
    }

    private companion object {
        const val TTL_MS = 60_000L
    }
}
