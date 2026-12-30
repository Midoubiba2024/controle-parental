package fr.controleparental.child.enforce

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Build
import android.text.format.DateFormat
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.attention.AttentionCoordinator
import java.util.Calendar
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * LOT 13a — Relie la décision du moteur à ce que l'enfant VOIT : écran de pause,
 * avertissement avant une échéance, effets des boutons. Toutes les méthodes
 * s'appellent sur le fil principal (WindowManager) et ne prennent JAMAIS le verrou
 * de la boucle : la comptabilité du temps (EnforcementManager.onPauseScreenShown)
 * est faite sur le fil de calcul.
 *
 * Règle n° 3 : à l'appui sur « Appel d'urgence », le composeur s'ouvre et l'écran
 * de pause se retire DANS LE MÊME GESTE (pas au passage suivant de la boucle) ; il
 * ne revient pas tant que le composeur passe devant, et une décision calculée
 * avant l'appui est jetée (génération). Le composeur est TOUJOURS tenté (le
 * libellé du bouton seul dépend de la téléphonie). S'il ne s'ouvre pas — exception,
 * ou lancement bloqué sans exception (appli recouverte toujours devant 3 s après)
 * —, l'écran de pause RESTE ou REVIENT avec une consigne honnête.
 */
class PauseScreenController(
    private val context: Context,
    private val overlay: BlockOverlay,
    private val manager: EnforcementManager,
    private val policyClient: PolicyClient,
    private val scope: CoroutineScope,
) : BlockOverlay.Actions {

    init {
        overlay.canCall = manager.canPlaceCalls()
    }

    /**
     * Applique le résultat d'un passage de la boucle (null = rien à recouvrir).
     * Renvoie true si l'écran de pause est affiché : la boucle en informe
     * EnforcementManager sur son propre fil.
     */
    fun render(evaluation: EnforcementManager.Evaluation?): Boolean {
        val model = evaluation?.screen
        val shown = if (model != null) overlay.show(model, this) else { overlay.hide(); false }
        // Appui sur « Appel d'urgence » / « Accueil » resté sans effet (lancement
        // bloqué sans exception) : l'écran de pause est revenu, avec une consigne.
        if (model != null && shown) evaluation?.failedDismiss?.let { kind ->
            overlay.showNoticeFor(model.pkg, model.reason, dismissFailedText(kind))
        }
        evaluation?.warning?.let { warn(it) }
        return shown
    }

    override fun onRequest(model: PauseScreenModel) {
        overlay.clearNotice()          // nouvel essai : l'ancienne consigne disparaît
        scope.launch {
            val ok = runCatching { manager.sendRequest(policyClient, model) }.getOrDefault(false)
            // Succès : l'écran de pause affiche « Demande envoyée… » au passage suivant.
            if (!ok) withContext(Dispatchers.Main) {
                overlay.showNoticeFor(model.pkg, model.reason, context.getString(R.string.extra_time_request_failed))
            }
        }
    }

    override fun onGrace(model: PauseScreenModel) {
        val minutes = manager.useGrace(model) ?: return
        hideNow()
        toast(context.resources.getQuantityString(R.plurals.block_grace_started, minutes, minutes))
    }

    override fun onHome(model: PauseScreenModel) {
        manager.onDismissRequested(model.pkg, DismissHold.Kind.HOME)
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // Toujours un lanceur SYSTÈME (un accueil tiers peut être lui-même bloqué).
        val systemHome = manager.homeForButton()?.let { Intent(home).setPackage(it) }
        if (start(systemHome) || start(home)) {
            hideNow()
        } else {
            manager.cancelDismiss()
            overlay.showNoticeFor(model.pkg, model.reason, dismissFailedText(DismissHold.Kind.HOME))
        }
    }

    override fun onEmergency(model: PauseScreenModel) {
        // D'abord l'attente (ni la boucle ni un message des parents ne recouvrira le
        // composeur), puis le composeur — TOUJOURS tenté, quel que soit le libellé du
        // bouton —, puis le retrait de l'écran de pause dans le même geste.
        manager.onDismissRequested(model.pkg, DismissHold.Kind.EMERGENCY)
        AttentionCoordinator.onDialerOpening()
        val recovery = DialerIntent.Recovery(
            foreground = manager::dialerForeground,
            beforeRetry = { foreground ->
                foreground == DialerIntent.Foreground.OWN_APP || run {
                    val shown = overlay.show(model, this)
                    if (shown) scope.launch { manager.onPauseScreenShown(true, model.pkg) }
                    shown
                }
            },
            onRetrySuccess = { if (overlay.isShowing) hideNow() },
            onRetryFailed = { showEmergencyFailure(model) },
        )
        if (DialerIntent.open(context, Config.EMERGENCY_NUMBER, recovery = recovery)) {
            hideNow()
        } else {
            showEmergencyFailure(model)
        }
    }

    private fun showEmergencyFailure(model: PauseScreenModel) {
        manager.cancelDismiss()
        overlay.show(model, this)
        overlay.showNoticeFor(model.pkg, model.reason, dismissFailedText(DismissHold.Kind.EMERGENCY))
        scope.launch { manager.onPauseScreenShown(overlay.isShowing, model.pkg) }
    }

    private fun dismissFailedText(kind: DismissHold.Kind): String = when (DismissHold.failure(kind, overlay.canCall)) {
        DismissHold.Failure.CALL_NOT_OPENED -> context.getString(R.string.block_emergency_not_opened, Config.EMERGENCY_NUMBER)
        DismissHold.Failure.CANNOT_CALL -> context.getString(R.string.block_emergency_unavailable, Config.EMERGENCY_NUMBER)
        DismissHold.Failure.HOME_NOT_OPENED -> context.getString(R.string.block_home_failed)
    }

    /** true si l'activité a été lancée. */
    private fun start(intent: Intent?): Boolean {
        if (intent == null) return false
        return try {
            context.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    /** Retrait immédiat ; la comptabilité suit sur le fil de calcul (jamais le verrou ici). */
    private fun hideNow() {
        overlay.hide()
        scope.launch { manager.onPauseScreenShown(false, null) }
    }

    private fun toast(message: String) {
        Toast.makeText(context, message, Toast.LENGTH_LONG).show()
    }

    /**
     * Avertissement visible avant l'échéance : notification (au-dessus de l'appli
     * en cours) ; si les notifications sont coupées, un message bref à l'écran.
     * Le texte donne le temps RÉELLEMENT restant pour une limite, l'heure de début
     * pour un horaire. Une seule notification, remplacée d'un seuil à l'autre.
     */
    private fun warn(w: UpcomingWarning) {
        val text = warningText(w)
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) { toast(text); return }
        runCatching {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                nm.createNotificationChannel(
                    NotificationChannel(CHANNEL, context.getString(R.string.warning_channel), NotificationManager.IMPORTANCE_HIGH)
                        .apply { description = context.getString(R.string.warning_channel_description) },
                )
                if (nm.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) {
                    toast(text); return
                }
            }
            val n = NotificationCompat.Builder(context, CHANNEL)
                .setContentTitle(context.getString(R.string.warning_title))
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setSmallIcon(R.drawable.ic_notification)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setAutoCancel(true)
                .setTimeoutAfter(WARNING_TIMEOUT_MS)
                .setGroup(NotificationGroups.alert(WARNING_NOTIF_ID))
                .build()
            nm.notify(WARNING_NOTIF_ID, n)
        }.onFailure { toast(text) }
    }

    private fun warningText(w: UpcomingWarning): String {
        val start = w.startMinuteOfDay
        return when (w.reason) {
            BlockReason.LIMIT_APP -> plural(R.plurals.warning_limit_app, w.shownMinutes)
            BlockReason.LIMIT_CATEGORY -> plural(R.plurals.warning_limit_category, w.shownMinutes)
            BlockReason.LIMIT_GLOBAL -> plural(R.plurals.warning_limit_global, w.shownMinutes)
            BlockReason.SCHEDULE_DOWNTIME ->
                if (start != null) context.getString(R.string.warning_downtime_at, timeOf(start))
                else plural(R.plurals.warning_downtime, w.shownMinutes)
            else ->
                if (start != null) context.getString(R.string.warning_schedule_at, timeOf(start))
                else plural(R.plurals.warning_schedule, w.shownMinutes)
        }
    }

    private fun plural(res: Int, n: Int) = context.resources.getQuantityString(res, n, n)

    /** Heure locale au format choisi par l'utilisateur (12 h / 24 h). */
    private fun timeOf(minuteOfDay: Int): String {
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, minuteOfDay / 60); set(Calendar.MINUTE, minuteOfDay % 60)
        }
        return DateFormat.getTimeFormat(context).format(cal.time)
    }

    private companion object {
        const val CHANNEL = "pause_warnings"
        // Plage disjointe de la supervision (1001) et des messages (2002, 3000-3999).
        const val WARNING_NOTIF_ID = NotificationIds.PAUSE_WARNING
        const val WARNING_TIMEOUT_MS = 90_000L
    }
}
