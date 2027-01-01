package fr.controleparental.child.compliance

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import fr.controleparental.child.MainActivity
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R

/**
 * LOT 38 — « Partager le détail de tes appels ? » : une notification ordinaire par demande des
 * parents. La toucher ouvre l'application, qui montre l'écran d'accord ; elle ne contient aucun
 * bouton de réponse, pour que l'enfant ne réponde pas sans avoir lu.
 */
object CallConsentNotice {

    const val CHANNEL = "call_consent"

    /** Faux si les notifications de l'application sont coupées : la demande sera annoncée plus tard. */
    fun show(context: Context): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.calls_channel), NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = context.getString(R.string.calls_channel_description)
            },
        )
        val text = context.getString(R.string.calls_notice_text)
        val open = PendingIntent.getActivity(
            context, NotificationIds.CALLS_REQUESTED,
            Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(context.getString(R.string.calls_notice_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setGroup(NotificationGroups.alert(NotificationIds.CALLS_REQUESTED))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        nm.notify(NotificationIds.CALLS_REQUESTED, n)
        return true
    }

    fun clear(context: Context) =
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NotificationIds.CALLS_REQUESTED)
}
