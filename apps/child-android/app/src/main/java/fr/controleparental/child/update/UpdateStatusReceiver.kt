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
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val version = intent.getIntExtra(AppUpdater.EXTRA_VERSION, 0)
        // Message technique d'Android (ex. INSTALL_FAILED_…) : journal seulement, pour le diagnostic.
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        val confirm: Intent? = if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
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
                runCatching { AppUpdater.onInstallStatus(app, status, version, confirm, message) }
            } finally {
                pending.finish()
            }
        }
    }
}
