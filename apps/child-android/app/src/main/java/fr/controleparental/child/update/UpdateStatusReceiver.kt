package fr.controleparental.child.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * LOT 18 — Compte rendu d'Android sur une installation lancée par [AppUpdater]
 * (non exporté : seul PackageInstaller, par l'intention en attente de l'app, le
 * déclenche). En cas de succès, l'app est remplacée avant même ce message : c'est
 * MY_PACKAGE_REPLACED (BootReceiver) qui prend la suite.
 */
class UpdateStatusReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != AppUpdater.ACTION_INSTALL_STATUS) return
        val version = intent.getIntExtra(AppUpdater.EXTRA_VERSION, 0)
        val report = UpdatePolicy.InstallReport(
            status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE),
            sessionId = intent.intExtraOrNull(PackageInstaller.EXTRA_SESSION_ID),
            // Message technique d'Android (ex. INSTALL_FAILED_…) : journal du téléphone et choix
            // de la raison. Il ne part jamais au serveur.
            message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE),
            legacyStatus = intent.intExtraOrNull(EXTRA_LEGACY_STATUS),
            developerVerificationFailed = intent.hasExtra(EXTRA_DEVELOPER_VERIFICATION_FAILURE_REASON),
        )
        val confirm: Intent? = if (report.status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            } else {
                @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
            }
        } else null
        val app = context.applicationContext
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                runCatching { AppUpdater.onInstallStatus(app, version, report, confirm) }
            } finally {
                pending.finish()
            }
        }
    }

    private fun Intent.intExtraOrNull(name: String): Int? = if (hasExtra(name)) getIntExtra(name, 0) else null

    private companion object {
        // Informations jointes par Android, lues par leur nom : la première n'est pas publique, la
        // seconde n'existe que dans une version d'Android plus récente que celle de compilation.
        const val EXTRA_LEGACY_STATUS = "android.content.pm.extra.LEGACY_STATUS"
        const val EXTRA_DEVELOPER_VERIFICATION_FAILURE_REASON = "android.content.pm.extra.DEVELOPER_VERIFICATION_FAILURE_REASON"
    }
}
