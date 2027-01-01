package fr.controleparental.child.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionSignal
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.ReinforcedEnforcer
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
 *     parent (device_status.perm_device_admin = false, ligne réduite). Android
 *     appelle onDisabled AVANT la désactivation effective : « false » est donc
 *     envoyé explicitement (AdminRemovalPolicy), sauf si l'app est propriétaire
 *     de l'appareil. Envoi impossible (réseau) : le retrait est mémorisé et
 *     renvoyé par la surveillance (SupervisionWatchdog) jusqu'à réception, ou
 *     jusqu'à la réactivation de l'administrateur.
 * Android exige de retirer l'administrateur AVANT de désinstaller l'app : ce
 * signal est donc aussi le dernier avertissement possible avant une
 * désinstallation (ensuite l'app ne peut plus rien envoyer : la console affiche
 * depuis quand le téléphone est silencieux).
 */
class AdminReceiver : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        val app = context.applicationContext ?: context
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                // dpm rappelle onEnabled : les protections et les règles en cache
                // s'appliquent immédiatement, puis le parent reçoit l'état réel.
                runCatching { ReinforcedActivation.applyNow(app) }
                val store = runCatching { SupervisionStore(app) }.getOrNull()
                val sent = store?.let {
                    runCatching { withTimeoutOrNull(SIGNAL_TIMEOUT_MS) { SupervisionSignal.reportProtections(app, it) } }
                        .getOrNull()
                }
                if (sent == true) runCatching { PolicyCache(app).adminRemovalUnreported = false }
            } finally {
                pending.finish()
            }
        }
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence =
        context.getString(R.string.device_admin_disable_warning)

    override fun onDisabled(context: Context, intent: Intent) {
        // Désenrôlement (l'app rend elle-même ce statut) : rien à signaler.
        val app = context.applicationContext ?: context
        val store = runCatching { SupervisionStore(app) }.getOrNull() ?: return
        if (!store.isEnrolled) return
        runCatching { notifyRemoved(app) }
        // Appelé AVANT la désactivation : lire l'état dirait encore « actif ».
        // isRemovingAdmin est une API cachée : on ne s'en sert pas.
        val deviceOwner = runCatching { ReinforcedEnforcer(app).isDeviceOwner() }.getOrDefault(false)
        val override = AdminRemovalPolicy.overrideOnDisabled(deviceOwner)
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val cache = runCatching { PolicyCache(app) }.getOrNull()
                // Mémorisé AVANT l'envoi : un processus tué en route ne perd pas le signal.
                if (!deviceOwner) runCatching { cache?.adminRemovalUnreported = true }
                val sent = withTimeoutOrNull(SIGNAL_TIMEOUT_MS) {
                    SupervisionSignal.reportProtections(app, store, deviceAdminOverride = override)
                } == true
                if (!AdminRemovalPolicy.pendingAfterDisabled(deviceOwner, sent)) {
                    runCatching { cache?.adminRemovalUnreported = false }
                }
            } finally {
                pending.finish()
            }
        }
    }

    private fun notifyRemoved(app: Context) = notifyChange(app, false)

    companion object {
        fun notifyChange(app: Context, activated: Boolean) {
            val id = if (activated) NotificationIds.REINFORCED else NotificationIds.DEVICE_ADMIN_REMOVED
            val intent = Intent(app, MainActivity::class.java)
            if (activated) intent.setAction(MainActivity.ACTION_PROTECTIONS)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_ID, app.getString(R.string.protection_channel), NotificationManager.IMPORTANCE_DEFAULT,
                    ),
                )
            }
            val text = app.getString(if (activated) R.string.reinforced_notice else R.string.device_admin_removed_text)
            val open = PendingIntent.getActivity(
                app, id, intent, PendingIntent.FLAG_IMMUTABLE,
            )
            val n = NotificationCompat.Builder(app, CHANNEL_ID)
                .setSubText(app.getString(R.string.amana_supervision))
                .setContentTitle(app.getString(if (activated) R.string.reinforced_title else R.string.device_admin_removed_title))
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setSmallIcon(R.drawable.ic_notification)
                .setContentIntent(open)
                .setAutoCancel(true)
                .setGroup(NotificationGroups.alert(id))
                .build()
            if (activated) nm.notify(NotificationIds.REINFORCED, n)
            else nm.notify(NotificationIds.DEVICE_ADMIN_REMOVED, n)
        }

        const val CHANNEL_ID = "protection_changes"
        const val SIGNAL_TIMEOUT_MS = 8_000L
    }
}
