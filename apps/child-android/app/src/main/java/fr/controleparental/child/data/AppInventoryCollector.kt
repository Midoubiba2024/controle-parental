package fr.controleparental.child.data

import android.content.Context
import android.content.pm.LauncherApps
import android.os.Process
import fr.controleparental.child.enforce.SystemPackages

/**
 * Inventaire des apps installées via LauncherApps (apps LANÇABLES), ce qui évite
 * la permission large QUERY_ALL_PACKAGES, plus l'écran d'accueil tiers choisi
 * comme lanceur par défaut (LOT 13a). Métadonnées uniquement.
 */
class AppInventoryCollector(private val context: Context) {

    data class AppRow(
        val packageName: String,
        val appLabel: String?,
        val category: String?,
        val isSystem: Boolean,
        val installedAt: Long?,     // epoch ms (firstInstallTime) ou null
    )

    /**
     * [notBefore] (LOT 21) : instant d'appairage ; [gaps] : coupures observées (heure brute).
     * Une date d'installation antérieure ou dans une coupure part INCONNUE
     * (CollectionWindows.installedAtSince) ; 0 = pas de borne.
     */
    fun collect(notBefore: Long = 0L, gaps: List<VisibilityGaps.Gap> = emptyList()): List<AppRow> {
        val launcher = context.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
        val pm = context.packageManager
        val seen = HashSet<String>()
        val rows = mutableListOf<AppRow>()

        for (activity in launcher.getActivityList(null, Process.myUserHandle())) {
            val pkg = activity.applicationInfo.packageName
            if (pkg == context.packageName || !seen.add(pkg)) continue
            val info = activity.applicationInfo
            val installedAt = try {
                pm.getPackageInfo(pkg, 0).firstInstallTime
            } catch (_: Exception) {
                null
            }
            rows += AppRow(
                packageName = pkg,
                appLabel = activity.label?.toString(),
                category = AppMeta.categoryOf(info),
                isSystem = AppMeta.isSystem(info),
                installedAt = CollectionWindows.installedAtSince(installedAt, notBefore, gaps),
            )
        }
        // LOT 13a : un écran d'accueil TIERS choisi par l'enfant (navigateur
        // « kiosque »…) n'a pas forcément d'icône de lancement : on l'ajoute pour
        // que le parent le voie et puisse le bloquer depuis la console.
        SystemPackages(context).thirdPartyHome()?.let { home ->
            if (home != context.packageName && seen.add(home)) {
                runCatching {
                    val info = pm.getApplicationInfo(home, 0)
                    rows += AppRow(
                        packageName = home,
                        appLabel = pm.getApplicationLabel(info).toString(),
                        category = AppMeta.categoryOf(info),
                        isSystem = AppMeta.isSystem(info),
                        installedAt = CollectionWindows.installedAtSince(
                            runCatching { pm.getPackageInfo(home, 0).firstInstallTime }.getOrNull(), notBefore, gaps,
                        ),
                    )
                }
            }
        }
        return rows
    }
}
