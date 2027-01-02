package fr.controleparental.child.location

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import fr.controleparental.child.MainActivity
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import java.util.concurrent.ConcurrentHashMap

/**
 * LOT 14 — Prévient L'ENFANT, par une notification visible, que ses parents ont
 * vu son SOS ou ont répondu « Aide en route », même si l'écran « Mes données »
 * est fermé. Aucune donnée n'est collectée ici.
 */
object SosNotifier {

    // Canal et numéro PROPRES au suivi du SOS (« vu », « Aide en route ») : l'avis
    // « SOS sans position » du LOT 13d a les siens (canal sos_status, 2020).
    private const val CHANNEL_ID = "sos_follow"
    // Une notification PAR SOS : étiquette (tag) = id du SOS, même numéro. « Aide en
    // route » remplace « vu » pour le même SOS ; deux SOS ne s'écrasent pas.
    // Numéro déclaré dans le registre NotificationIds (unicité : NotificationIdsTest).
    private const val NOTIF_ID = NotificationIds.SOS_FOLLOW

    /**
     * Étape la plus avancée déjà MONTRÉE à l'enfant, par SOS, pour ce processus :
     * par la carte, le bandeau (écran au premier plan) ou une notification. Partagé
     * entre l'écran et la boucle du service (même processus) : pas de seconde
     * notification pour ce que l'enfant a déjà vu à l'écran.
     */
    private val shown = ConcurrentHashMap<String, SosDelivery.Stage>()

    fun alreadyShown(sosId: String, stage: SosDelivery.Stage): Boolean =
        shown[sosId]?.let { it >= stage } == true

    fun markShown(sosId: String, stage: SosDelivery.Stage) {
        shown.merge(sosId, stage) { a, b -> if (a >= b) a else b }
    }

    /** Trois impulsions longues, sans répétition ni son. Android applique les réglages
     * de vibration des notifications, y compris lorsque le service est seul actif. */
    @Suppress("DEPRECATION")
    fun vibrateHelp(context: Context, screen: SosScreen) {
        if (!screen.canVibrate() || !canNotify(context)) return
        runCatching {
            val vibrator = context.getSystemService(Vibrator::class.java) ?: return
            val pattern = VibrationEffect.createWaveform(longArrayOf(0, 450, 200, 450, 200, 450), -1)
            val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build()
            vibrator.vibrate(pattern, attributes)
        }
    }

    /**
     * L'app a été ouverte en TOUCHANT la notification « Aide en route » : id de ce SOS
     * (SosFollow.tappedHelp), sinon null. L'enfant l'a vue, écran allumé et
     * déverrouillé ; « vue » est alors mémorisée par l'écran (SosFollowStore).
     */
    fun tappedHelpSosId(intent: Intent?): String? = intent?.let {
        SosFollow.tappedHelp(
            action = it.action,
            launchedFromHistory = (it.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0,
            sosId = it.getStringExtra(SosFollow.EXTRA_SOS_ID),
        )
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
     *   « Aide en route » est publique sur l'écran verrouillé, et la toucher ouvre
     *   l'app en signalant ce SOS ([tappedHelpSosId]).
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
            val help = stage == SosDelivery.Stage.HELP_COMING
            val open = if (help) {
                // Toucher « Aide en route » ouvre l'app ET vaut « vue » (id du SOS en extra,
                // MyDataScreen). Une PendingIntent par SOS (code de requête), extra à jour.
                PendingIntent.getActivity(
                    context,
                    sosId.hashCode(),
                    Intent(context, MainActivity::class.java)
                        .setAction(SosFollow.HELP_TAPPED_ACTION)
                        .putExtra(SosFollow.EXTRA_SOS_ID, sosId),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            } else {
                PendingIntent.getActivity(
                    context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
                )
            }
            val body = context.getString(text)
            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSubText(context.getString(R.string.amana_supervision))
                .setContentTitle(context.getString(title))
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setSmallIcon(R.drawable.ic_notification)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(open)
                .setAutoCancel(true)
                .setGroup(NotificationGroups.alert(NOTIF_ID))
            // « Aide en route » lisible aussi sur l'écran verrouillé : le texte ne contient
            // ni position ni donnée personnelle (titre et phrase fixes, strings.xml).
            if (help) builder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            nm.notify(sosId, NOTIF_ID, builder.build())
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
