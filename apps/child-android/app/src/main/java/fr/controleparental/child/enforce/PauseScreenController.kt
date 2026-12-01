package fr.controleparental.child.enforce

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import fr.controleparental.child.Config
import fr.controleparental.child.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * LOT 13a — Relie la décision du moteur à ce que l'enfant VOIT : écran de pause,
 * avertissement avant une échéance, effets des boutons. Toutes les méthodes
 * s'appellent sur le fil principal (WindowManager).
 *
 * Règle n° 3 : à l'appui sur « Appel d'urgence », l'écran de pause se retire
 * IMMÉDIATEMENT (pas au passage suivant de la boucle) et ne revient pas pendant
 * que le composeur passe devant ([EnforcementManager.onDismissRequested]).
 */
class PauseScreenController(
    private val context: Context,
    private val overlay: BlockOverlay,
    private val manager: EnforcementManager,
    private val policyClient: PolicyClient,
    private val scope: CoroutineScope,
) : BlockOverlay.Actions {

    /** Applique le résultat d'un passage de la boucle (null = rien à recouvrir). */
    fun render(evaluation: EnforcementManager.Evaluation?) {
        val model = evaluation?.screen
        val shown = if (model != null) overlay.show(model, this) else { overlay.hide(); false }
        // Le temps passé devant l'écran de pause ne compte pas dans les limites.
        manager.onPauseScreenShown(shown)
        evaluation?.warning?.let { warn(it) }
    }

    override fun onRequest(model: PauseScreenModel) {
        scope.launch {
            val ok = runCatching { manager.sendRequest(policyClient, model) }.getOrDefault(false)
            withContext(Dispatchers.Main) {
                toast(context.getString(if (ok) R.string.extra_time_request_sent else R.string.extra_time_request_failed))
            }
        }
    }

    override fun onGrace(model: PauseScreenModel) {
        val minutes = manager.useGrace() ?: return
        dismiss()
        toast(context.resources.getQuantityString(R.plurals.block_grace_started, minutes, minutes))
    }

    override fun onHome() {
        manager.onDismissRequested()
        dismiss()
        runCatching {
            context.startActivity(
                Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        }
    }

    override fun onEmergency() {
        // D'abord retirer l'écran de pause, ensuite ouvrir le composeur : rien ne
        // doit recouvrir ni retarder l'appel d'urgence.
        manager.onDismissRequested()
        dismiss()
        runCatching {
            context.startActivity(
                Intent(Intent.ACTION_DIAL, Uri.parse("tel:${Config.EMERGENCY_NUMBER}")).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        }
    }

    private fun dismiss() {
        overlay.hide()
        manager.onPauseScreenShown(false)
    }

    private fun toast(message: String) {
        Toast.makeText(context, message, Toast.LENGTH_LONG).show()
    }

    /**
     * Avertissement visible « il te reste N minutes » : notification (au-dessus de
     * l'appli en cours) ; si les notifications sont coupées, un message bref à
     * l'écran. Une seule notification, remplacée d'un seuil à l'autre.
     */
    private fun warn(w: UpcomingWarning) {
        val text = context.resources.getQuantityString(warningRes(w.reason), w.minutes, w.minutes)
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
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setAutoCancel(true)
                .setTimeoutAfter(WARNING_TIMEOUT_MS)
                .build()
            nm.notify(WARNING_NOTIF_ID, n)
        }.onFailure { toast(text) }
    }

    private companion object {
        const val CHANNEL = "pause_warnings"
        // Plage disjointe de la supervision (1001) et des messages (2002, 3000-3999).
        const val WARNING_NOTIF_ID = 2101
        const val WARNING_TIMEOUT_MS = 90_000L

        fun warningRes(reason: BlockReason): Int = when (reason) {
            BlockReason.LIMIT_APP -> R.plurals.warning_limit_app
            BlockReason.LIMIT_CATEGORY -> R.plurals.warning_limit_category
            BlockReason.LIMIT_GLOBAL -> R.plurals.warning_limit_global
            BlockReason.SCHEDULE_DOWNTIME -> R.plurals.warning_downtime
            else -> R.plurals.warning_schedule
        }
    }
}
