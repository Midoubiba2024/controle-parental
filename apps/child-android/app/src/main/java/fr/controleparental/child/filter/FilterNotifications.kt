package fr.controleparental.child.filter

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import fr.controleparental.child.ui.FilterActivity

/**
 * LOT 13b — Notifications du filtrage. Tout ce que le filtre fait ou ne fait plus
 * est DIT à l'enfant : actif, en pause, coupé (avec « Réactiver »), suspendu ou
 * contourné par le DNS privé, sites bloqués (avec la possibilité de demander l'accès).
 *
 * Aucune notification ne contient de NOM de site : elles peuvent s'afficher sur
 * l'écran verrouillé. Les noms ne sont visibles que dans l'écran « Filtrage du web ».
 */
object FilterNotifications {

    const val CHANNEL_STATUS = "web_filter"
    private const val CHANNEL_ALERT = "web_filter_alert"
    private const val CHANNEL_BLOCKED = "web_filter_blocked"
    const val ID_STATUS = NotificationIds.FILTER_STATUS
    private const val ID_ALERT = NotificationIds.FILTER_ALERT
    private const val ID_BLOCKED = NotificationIds.FILTER_BLOCKED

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

    /**
     * Les ALERTES du filtrage peuvent-elles réellement s'afficher ? Faux si l'enfant a
     * coupé les notifications de l'appli ou le canal « Filtrage désactivé », ou si
     * les notifications de l'appli sont suspendues (Android 10+). Dans ce
     * cas Android ignore notify() sans rien dire : on ne doit jamais prétendre (au
     * parent) qu'une alerte a été montrée.
     */
    fun canAlert(context: Context): Boolean = runCatching {
        ensureChannels(context)
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return@runCatching false
        // « Ne pas déranger » / notifications suspendues pour l'appli (Android 10+).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && manager(context).areNotificationsPaused()) return@runCatching false
        val ch = manager(context).getNotificationChannel(CHANNEL_ALERT)
        ch == null || ch.importance != NotificationManager.IMPORTANCE_NONE
    }.getOrDefault(false)

    private fun open(context: Context, action: String?, requestCode: Int): PendingIntent =
        PendingIntent.getActivity(
            context, requestCode, FilterActivity.intent(context, action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

    /** Notification PERMANENTE du service (premier plan) : dit l'état réel du tunnel. */
    fun status(context: Context, state: FilterState): Notification {
        ensureChannels(context)
        val (title, text, _) = when (state) {
            FilterState.PAUSED -> Triple(R.string.filter_paused_title, R.string.filter_paused_text, false)
            FilterState.BYPASSED -> Triple(R.string.filter_bypassed_title, R.string.filter_bypassed_short, true)
            FilterState.SUSPENDED_UPSTREAM -> Triple(R.string.filter_suspended_upstream_title, R.string.filter_suspended_upstream_short, true)
            else -> Triple(R.string.filter_notification_title, R.string.filter_notification_text, false)
        }
        return Notification.Builder(context, CHANNEL_STATUS)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(context.getString(title))
            .setContentText(context.getString(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)
            .setContentIntent(open(context, null, 0))
            .setCategory(Notification.CATEGORY_STATUS)
            .build()
    }

    fun updateStatus(context: Context, state: FilterState) {
        runCatching { manager(context).notify(ID_STATUS, status(context, state)) }
    }

    /** Publie une alerte et dit si elle a VRAIMENT pu s'afficher. */
    private fun alert(context: Context, title: Int, text: String, intent: PendingIntent, action: Notification.Action?, silent: Boolean = true): Boolean {
        if (!canAlert(context)) return false
        val b = Notification.Builder(context, CHANNEL_ALERT)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(context.getString(title))
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setAutoCancel(true)
            .setContentIntent(intent)
            .setGroup(NotificationGroups.alert(ID_ALERT))
        // L’état reste visible dès la coupure, sans son ni vibration. Une demande
        // explicite du parent conserve le comportement habituel de son canal.
        if (silent) b.setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
        if (action != null) b.addAction(action)
        return runCatching { manager(context).notify(ID_ALERT, b.build()) }.isSuccess
    }

    /**
     * Filtrage COUPÉ : l'enfant est prévenu, avec un bouton « Réactiver ».
     * [askedByParent] : le parent vient de demander la réactivation depuis sa console.
     * [otherVpn] : un autre VPN tourne ; il faut le déconnecter avant de réactiver.
     * Renvoie vrai seulement si la notification a réellement pu s'afficher.
     */
    internal fun showOff(context: Context, askedByParent: Boolean, otherVpn: Boolean = false, reason: FilterReason = FilterReason.UNKNOWN): Boolean {
        val reactivate = open(context, FilterActivity.ACTION_REACTIVATE, 1)
        val action = Notification.Action.Builder(null, context.getString(R.string.filter_reactivate_action), reactivate).build()
        val text = context.getString(if (askedByParent) R.string.filter_reactivate_asked_text else R.string.filter_disabled_text)
        // Un autre VPN occupe la place : l'enfant doit le déconnecter dans les réglages.
        val full = if (otherVpn) text + " " + context.getString(R.string.filter_other_vpn_notice) else if (askedByParent) text else context.getString(reason.label) + " " + text
        return alert(
            context,
            if (askedByParent) R.string.filter_reactivate_asked_title else R.string.filter_disabled_title,
            full, reactivate, action, silent = !askedByParent,
        )
    }

    /** Filtrage SUSPENDU parce que le « DNS privé » strict est réglé (sinon plus d'Internet). */
    fun showSuspendedPrivateDns(context: Context): Boolean =
        alert(context, R.string.filter_suspended_title, context.getString(R.string.filter_suspended_text), open(context, null, 2), null)

    /**
     * LOT 23 — Filtrage SUSPENDU parce que plus aucun résolveur ne répond alors
     * qu'Internet marche (le garder couperait tous les sites). Dit à l'enfant qu'aucun
     * site n'est filtré, que ses parents le voient, et que le filtrage repartira seul.
     */
    fun showSuspendedUpstream(context: Context, loop: Boolean): Boolean =
        alert(context, R.string.filter_suspended_upstream_title, context.getString(if (loop) R.string.filter_loop_text else R.string.filter_suspended_upstream_text), open(context, null, 2), null)

    /** Cas rare : DNS privé strict ET « Bloquer les connexions sans VPN » : impossible de suspendre. */
    fun showBypassed(context: Context): Boolean =
        alert(context, R.string.filter_bypassed_title, context.getString(R.string.filter_bypassed_text), open(context, null, 2), null)

    /** Le filtrage est de nouveau actif : l'alerte « coupé / suspendu / contourné » n'a plus lieu d'être. */
    fun clearAlert(context: Context) {
        runCatching { manager(context).cancel(ID_ALERT) }
    }

    /**
     * « Sites bloqués — demander l'accès ? » : UNE notification regroupée, SANS nom de
     * site, qui compte les NOUVEAUX sites bloqués depuis la dernière ouverture de
     * l'écran ; la fréquence est bornée par [BlockNotifyPolicy].
     */
    fun showBlocked(context: Context, newSites: Int) {
        if (newSites <= 0) return
        ensureChannels(context)
        val title = context.resources.getQuantityString(R.plurals.filter_blocked_title, newSites, newSites)
        val text = context.getString(R.string.filter_blocked_text)
        val n = Notification.Builder(context, CHANNEL_BLOCKED)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setAutoCancel(true)
            .setContentIntent(open(context, null, 3))
            .setGroup(NotificationGroups.alert(ID_BLOCKED))
            .build()
        runCatching { manager(context).notify(ID_BLOCKED, n) }
    }

    /** L'enfant a ouvert l'écran de filtrage : la notification « sites bloqués » est lue. */
    fun clearBlocked(context: Context) {
        runCatching { manager(context).cancel(ID_BLOCKED) }
    }

    fun clearAll(context: Context) {
        runCatching { manager(context).cancel(ID_ALERT); manager(context).cancel(ID_BLOCKED) }
    }
}
