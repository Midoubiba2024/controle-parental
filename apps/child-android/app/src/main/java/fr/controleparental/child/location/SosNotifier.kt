package fr.controleparental.child.location

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R

/**
 * LOT 14 — Prévient L'ENFANT, par une notification visible, que ses parents ont
 * vu son SOS ou ont répondu « Aide en route », même si l'écran « Mes données »
 * est fermé. Aucune donnée n'est collectée ici.
 */
object SosNotifier {

    private const val CHANNEL_ID = "sos_status"
    private const val NOTIF_ID = 2020

    /**
     * Étape la plus avancée déjà MONTRÉE à l'enfant, par SOS, pour ce processus :
     * par la carte SOS (écran au premier plan) ou par une notification. Partagé
     * entre l'écran et la boucle du service (même processus) : pas de seconde
     * notification pour ce que l'enfant a déjà vu à l'écran.
     */
    private val shown = java.util.concurrent.ConcurrentHashMap<String, SosDelivery.Stage>()

    fun alreadyShown(sosId: String, stage: SosDelivery.Stage): Boolean =
        shown[sosId]?.let { it >= stage } == true

    fun markShown(sosId: String, stage: SosDelivery.Stage) {
        shown.merge(sosId, stage) { a, b -> if (a >= b) a else b }
    }

    /**
     * Affiche la notification de l'étape [stage] (SEEN ou HELP_COMING).
     * @return true seulement si elle a RÉELLEMENT pu être affichée (notifications
     *   autorisées, canal non coupé) — l'appelant ne signale « affiché » au
     *   serveur que dans ce cas.
     */
    fun show(context: Context, stage: SosDelivery.Stage): Boolean {
        val (title, text) = when (stage) {
            SosDelivery.Stage.SEEN -> R.string.sos_notif_seen_title to R.string.sos_notif_seen_text
            SosDelivery.Stage.HELP_COMING -> R.string.sos_notif_help_title to R.string.sos_notif_help_text
            else -> return false
        }
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
        return runCatching {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    context.getString(R.string.sos_channel),
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = context.getString(R.string.sos_channel_description) },
            )
            // Canal coupé par l'utilisateur : rien ne s'afficherait.
            if (nm.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) {
                return@runCatching false
            }
            val open = PendingIntent.getActivity(
                context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
            )
            val body = context.getString(text)
            val n = NotificationCompat.Builder(context, CHANNEL_ID)
                .setContentTitle(context.getString(title))
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build()
            nm.notify(NOTIF_ID, n)
            true
        }.getOrDefault(false)
    }
}
