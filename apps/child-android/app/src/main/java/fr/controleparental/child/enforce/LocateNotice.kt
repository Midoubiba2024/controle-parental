package fr.controleparental.child.enforce

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R

/**
 * LOT 21 — « Tes parents ont demandé où tu es » : notification BRÈVE et VISIBLE à
 * chaque demande de position (commande `locate`) exécutée, sur un canal dédié
 * (l'enfant peut le régler, jamais le cacher en silence : la page « Mes données » et
 * le journal le disent aussi). Elle dit si la position est partie ou non.
 * Jamais pour une commande remise à plus tard (état transitoire).
 */
object LocateNotice {

    const val CHANNEL = "locate_requests"

    /** Durée d'affichage : la notification s'efface d'elle-même ensuite (brève). */
    const val TIMEOUT_MS = 30 * 60_000L

    /** Texte détaillé selon le compte rendu de la commande (pur). */
    fun detailRes(code: String): Int = when (code) {
        CommandPolicy.POSITION_SENT -> R.string.locate_notice_sent
        CommandPolicy.LOCATION_SHARING_OFF -> R.string.locate_notice_sharing_off
        else -> R.string.locate_notice_not_sent
    }

    fun show(context: Context, code: String) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.locate_channel), NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = context.getString(R.string.locate_channel_description)
                },
            )
        }
        val text = context.getString(detailRes(code))
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(context.getString(R.string.locate_notice_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setTimeoutAfter(TIMEOUT_MS)
            .setAutoCancel(true)
            .setGroup(NotificationGroups.alert(NotificationIds.LOCATE_REQUESTED))
            .build()
        nm.notify(NotificationIds.LOCATE_REQUESTED, n)
    }
}
