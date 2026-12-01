package fr.controleparental.child.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionSignal
import fr.controleparental.child.data.SupervisionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Récepteur d'administration d'appareil — requis pour lockNow() (verrouillage
 * instantané) et, en device owner, pour setPackagesSuspended() / user restrictions.
 *
 * Transparence : l'activation de l'administrateur d'appareil est explicite
 * (écran système) et la supervision reste visible (notification persistante).
 * Aucune capacité de masquage ni d'espionnage n'est utilisée ici.
 *
 * LOT 13d — retrait de la protection, dit clairement des deux côtés :
 *   * avant le retrait, Android affiche notre avertissement ([onDisableRequested]) :
 *     l'enfant sait que ses parents seront prévenus ;
 *   * après le retrait ([onDisabled]) : notification pour l'enfant et signal au
 *     parent (device_status.perm_device_admin = false, ligne réduite).
 * Android exige de retirer l'administrateur AVANT de désinstaller l'app : ce
 * signal est donc aussi le dernier avertissement possible avant une
 * désinstallation (ensuite l'app ne peut plus rien envoyer : la console affiche
 * depuis quand le téléphone est silencieux).
 */
class AdminReceiver : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        SupervisionSignal.reportProtectionsAsync(context)
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence =
        context.getString(R.string.device_admin_disable_warning)

    override fun onDisabled(context: Context, intent: Intent) {
        // Désenrôlement (l'app rend elle-même ce statut) : rien à signaler.
        val app = context.applicationContext ?: context
        val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return
        if (!store.isEnrolled) return
        runCatching { notifyRemoved(app) }
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                withTimeoutOrNull(SIGNAL_TIMEOUT_MS) { SupervisionSignal.reportProtections(app, store) }
            } finally {
                pending.finish()
            }
        }
    }

    private fun notifyRemoved(app: Context) {
        val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID, app.getString(R.string.protection_channel), NotificationManager.IMPORTANCE_DEFAULT,
                ),
            )
        }
        val text = app.getString(R.string.device_admin_removed_text)
        val open = PendingIntent.getActivity(
            app, 0, Intent(app, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        val n = NotificationCompat.Builder(app, CHANNEL_ID)
            .setContentTitle(app.getString(R.string.device_admin_removed_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        nm.notify(NOTIF_ID, n)
    }

    private companion object {
        const val CHANNEL_ID = "protection_changes"
        const val NOTIF_ID = 2011
        const val SIGNAL_TIMEOUT_MS = 8_000L
    }
}
