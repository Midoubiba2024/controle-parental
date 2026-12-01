package fr.controleparental.child.filter

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import fr.controleparental.child.R
import fr.controleparental.child.ui.FilterActivity

/**
 * LOT 13b — Notifications du filtrage. Tout ce que le filtre fait ou ne fait plus
 * est DIT à l'enfant : actif, coupé (avec « Réactiver »), contourné par le DNS
 * privé, site bloqué (avec la possibilité de demander l'accès).
 */
object FilterNotifications {

    const val CHANNEL_STATUS = "web_filter"
    private const val CHANNEL_ALERT = "web_filter_alert"
    private const val CHANNEL_BLOCKED = "web_filter_blocked"
    const val ID_STATUS = 1002
    private const val ID_ALERT = 2003
    private const val ID_BLOCKED = 2004

    private fun manager(context: Context) =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun ensureChannels(context: Context) {
        val nm = manager(context)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_STATUS, context.getString(R.string.filter_channel), NotificationManager.IMPORTANCE_LOW)
                .apply { description = context.getString(R.string.filter_channel_description) },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ALERT, context.getString(R.string.filter_disabled_channel), NotificationManager.IMPORTANCE_HIGH)
                .apply { description = context.getString(R.string.filter_alert_channel_description) },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_BLOCKED, context.getString(R.string.filter_blocked_channel), NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = context.getString(R.string.filter_blocked_channel_description) },
        )
    }

    private fun open(context: Context, action: String?, requestCode: Int): PendingIntent =
        PendingIntent.getActivity(
            context, requestCode, FilterActivity.intent(context, action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    /** Notification PERMANENTE du service (premier plan) : dit l'état réel. */
    fun status(context: Context, state: FilterState): Notification {
        ensureChannels(context)
        val bypassed = state == FilterState.BYPASSED
        return Notification.Builder(context, CHANNEL_STATUS)
            .setContentTitle(context.getString(if (bypassed) R.string.filter_bypassed_title else R.string.filter_notification_title))
            .setContentText(context.getString(if (bypassed) R.string.filter_bypassed_short else R.string.filter_notification_text))
            .setSmallIcon(if (bypassed) android.R.drawable.ic_dialog_alert else android.R.drawable.ic_menu_view)
            .setOngoing(true)
            .setContentIntent(open(context, null, 0))
            .setCategory(Notification.CATEGORY_STATUS)
            .build()
    }

    fun updateStatus(context: Context, state: FilterState) {
        runCatching { manager(context).notify(ID_STATUS, status(context, state)) }
    }

    /**
     * Filtrage COUPÉ : l'enfant est prévenu, avec un bouton « Réactiver ».
     * [askedByParent] : le parent vient de demander la réactivation depuis sa console.
     */
    fun showOff(context: Context, askedByParent: Boolean) {
        ensureChannels(context)
        val reactivate = open(context, FilterActivity.ACTION_REACTIVATE, 1)
        val text = context.getString(if (askedByParent) R.string.filter_reactivate_asked_text else R.string.filter_disabled_text)
        val n = Notification.Builder(context, CHANNEL_ALERT)
            .setContentTitle(context.getString(if (askedByParent) R.string.filter_reactivate_asked_title else R.string.filter_disabled_title))
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setAutoCancel(true)
            .setContentIntent(reactivate)
            .addAction(Notification.Action.Builder(null, context.getString(R.string.filter_reactivate_action), reactivate).build())
            .build()
        runCatching { manager(context).notify(ID_ALERT, n) }
    }

    /** Filtrage CONTOURNÉ par le « DNS privé » : dit clairement, avec la marche à suivre. */
    fun showBypassed(context: Context) {
        ensureChannels(context)
        val text = context.getString(R.string.filter_bypassed_text)
        val n = Notification.Builder(context, CHANNEL_ALERT)
            .setContentTitle(context.getString(R.string.filter_bypassed_title))
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setAutoCancel(true)
            .setContentIntent(open(context, null, 2))
            .build()
        runCatching { manager(context).notify(ID_ALERT, n) }
    }

    /** Le filtrage est de nouveau actif : l'alerte « coupé / contourné » n'a plus lieu d'être. */
    fun clearAlert(context: Context) {
        runCatching { manager(context).cancel(ID_ALERT) }
    }

    /**
     * « Site bloqué — demander l'accès ? » : UNE notification regroupée, mise à
     * jour avec les derniers sites ; la fréquence est bornée par [BlockNotifyPolicy].
     */
    fun showBlocked(context: Context, sites: List<String>) {
        if (sites.isEmpty()) return
        ensureChannels(context)
        val shown = sites.take(4).joinToString(", ")
        val title = context.resources.getQuantityString(R.plurals.filter_blocked_title, sites.size, sites.size)
        val text = context.getString(R.string.filter_blocked_text, shown)
        val n = Notification.Builder(context, CHANNEL_BLOCKED)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setAutoCancel(true)
            .setContentIntent(open(context, null, 3))
            .build()
        runCatching { manager(context).notify(ID_BLOCKED, n) }
    }

    fun clearAll(context: Context) {
        runCatching { manager(context).cancel(ID_ALERT); manager(context).cancel(ID_BLOCKED) }
    }
}
