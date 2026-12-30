package fr.controleparental.child.service

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings

/**
 * Migration vers fr.coconfamilial.enfant : détecte la présence simultanée de l'ancienne
 * application (fr.controleparental.child) pour éviter deux services de supervision et
 * deux filtres VPN en conflit, bloquer tout nouvel appairage tant qu'elle est présente,
 * et ouvrir directement sa fiche système (sans demander REQUEST_DELETE_PACKAGES).
 */
object LegacyAppGuard {
    const val LEGACY_PACKAGE = "fr.controleparental.child"

    fun isLegacyInstalled(context: Context): Boolean {
        if (context.packageName == LEGACY_PACKAGE) return false
        return runCatching {
            val pm = context.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(LEGACY_PACKAGE, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(LEGACY_PACKAGE, 0)
            }
            true
        }.getOrDefault(false)
    }

    /**
     * Ouvre la fiche système de l'ancienne application dans sa propre tâche (FLAG_ACTIVITY_NEW_TASK),
     * afin que Settings ne reste pas empilé au-dessus de MainActivity après la désinstallation
     * (constaté sur Android 14 / SpaActivity).
     */
    fun detailsIntent(): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", LEGACY_PACKAGE, null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}
