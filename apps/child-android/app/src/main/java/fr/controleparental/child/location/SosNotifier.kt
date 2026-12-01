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
import java.util.concurrent.ConcurrentHashMap

/**
 * LOT 14 — Prévient L'ENFANT, par une notification visible, que ses parents ont
 * vu son SOS ou ont répondu « Aide en route », même si l'écran « Mes données »
 * est fermé. Aucune donnée n'est collectée ici.
 */
object SosNotifier {

    private const val CHANNEL_ID = "sos_status"
    // Une notification PAR SOS : étiquette (tag) = id du SOS, même numéro. « Aide en
    // route » remplace « vu » pour le même SOS ; deux SOS ne s'écrasent pas.
    private const val NOTIF_ID = 2020

    /**
     * Étape la plus avancée déjà MONTRÉE à l'enfant, par SOS, pour ce processus :
     * par la carte SOS (écran au premier plan) ou par une notification. Partagé
     * entre l'écran et la boucle du service (même processus) : pas de seconde
     * notification pour ce que l'enfant a déjà vu à l'écran.
     */
    private val shown = ConcurrentHashMap<String, SosDelivery.Stage>()

    fun alreadyShown(sosId: String, stage: SosDelivery.Stage): Boolean =
        shown[sosId]?.let { it >= stage } == true

    fun markShown(sosId: String, stage: SosDelivery.Stage) {
        shown.merge(sosId, stage) { a, b -> if (a >= b) a else b }
    }

    /**
     * « Aide en route » réellement VUE par l'enfant (carte SOS au premier plan, ou
     * notification affichée écran allumé) et pas encore enregistrée par le serveur :
     * SOS → instant où elle a été vue (temps écoulé, [BootClock]). La boucle du
     * service envoie et réessaie ce signal (LocationCoordinator) ; l'écran l'envoie
     * aussi tout de suite.
     */
    private val helpSeen = ConcurrentHashMap<String, Long>()

    fun markHelpSeen(sosId: String, atElapsedMs: Long) {
        helpSeen.putIfAbsent(sosId, atElapsedMs)
    }

    fun helpSeenToConfirm(): Map<String, Long> = helpSeen.toMap()

    fun hasHelpSeenToConfirm(): Boolean = helpSeen.isNotEmpty()

    fun forgetHelpSeen(sosId: String) {
        helpSeen.remove(sosId)
    }

    /** Notifications de l'app autorisées et canal SOS non coupé (canal pas encore créé : autorisé). */
    fun canNotify(context: Context): Boolean = runCatching {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return@runCatching false
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return@runCatching false
        nm.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
    }.getOrDefault(false)

    /**
     * Affiche la notification de l'étape [stage] (SEEN ou HELP_COMING) du SOS [sosId].
     * @return true seulement si elle a RÉELLEMENT pu être postée (notifications
     *   autorisées, canal non coupé). Postée ne veut pas dire vue : voir
     *   [SosFollow.notificationAck] avant de signaler « affichée » au serveur.
     */
    fun show(context: Context, sosId: String, stage: SosDelivery.Stage): Boolean {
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
            nm.notify(sosId, NOTIF_ID, n)
            true
        }.getOrDefault(false)
    }

    /**
     * La notification du SOS [sosId] est-elle encore affichée (ni balayée, ni
     * touchée) ? null = inconnu (lecture impossible).
     */
    fun isShowing(context: Context, sosId: String): Boolean? {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return null
        return runCatching { nm.activeNotifications.any { it.id == NOTIF_ID && it.tag == sosId } }.getOrNull()
    }
}
