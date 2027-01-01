package fr.controleparental.child.enforce

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.MainActivity
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.R
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.attention.AttentionPolicy
import fr.controleparental.child.data.ReportRunner
import fr.controleparental.child.data.ReportTrigger
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.data.SupervisionSignal
import fr.controleparental.child.service.Unenrollment
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.location.CheckInResult
import fr.controleparental.child.update.AppUpdater
import fr.controleparental.child.location.LocationCoordinator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * LOT 2/3/13d — Applique les COMMANDES parent → enfant relevées par PolicyClient,
 * puis RAPPORTE au parent ce qui s'est réellement passé (CommandPolicy). Toutes
 * les actions sont VISIBLES par l'enfant :
 *   * pause             → l'écran de pause s'affiche (via la boucle du service) ;
 *                         pause avec durée : fin appliquée par le téléphone ;
 *   * lock_now          → écran verrouillé (administrateur de l'appareil), annoncé
 *                         par une notification visible sur l'écran verrouillé ;
 *                         sinon écran de pause ; supervision arrêtée sans
 *                         administrateur : rien n'est posé (échec rapporté) ;
 *                         attend la fin d'un appel téléphonique (112 compris) ;
 *   * resume            → la pause est levée ;
 *   * ring              → l'appareil sonne sur le flux alarme, 60 s au plus,
 *                         avec un grand écran « Arrêter la sonnerie » (LOT 19) ;
 *                         jamais pendant un appel ni depuis la tâche de fond (RingPolicy) ;
 *   * ring_stop         → arrête la sonnerie en cours (LOT 19) ;
 *   * message           → en petit (niveau Normal) : notification visible avec le
 *                         message du parent ; en grand (Important, LOT 19) : au milieu
 *                         de l'écran, « J'ai lu » (AttentionCoordinator) ; avec ou sans
 *                         son, au choix du parent (LOT 36) ;
 *   * locate            → check-in de position ponctuel (LOT 3, D2), jamais sans
 *                         notification de supervision visible ;
 *   * refresh_report    → relevé complet immédiat (LOT 17), jamais sans
 *                         notification de supervision visible.
 *
 * Une commande dont la DATE LIMITE est passée n'est jamais exécutée : elle est
 * marquée « expirée ». Le verrouillage réel passe par ReinforcedEnforcer.lockNow()
 * si l'app est administrateur de l'appareil ; sinon simple pause — et le parent
 * en est informé. L'urgence 112 reste toujours joignable (l'écran de pause
 * propose l'appel, aucune capture d'appel).
 *
 * Appelé par la boucle du service ET, en repli, par la tâche de surveillance
 * (SupervisionWatchdog) quand le service ne tourne pas : un verrou de processus
 * empêche toute double exécution.
 */
class CommandExecutor(
    private val context: Context,
    private val cache: PolicyCache,
    private val reinforced: ReinforcedEnforcer,
    private val location: LocationCoordinator? = null,
) {
    private val store = SupervisionStore(context)
    private val policyClient = PolicyClient(store)

    suspend fun processPending(): Boolean = processLock.withLock {
        // Enrôlement capturé AVANT le réseau (garde LOT 12b, voir apply()).
        val deviceId = SupervisionStore.current.value?.deviceId ?: return@withLock false
        val pulled = policyClient.pullCommands(BootClock.elapsedMs()) ?: return@withLock false
        for (c in pulled.commands) {
            // Compte rendu déjà refusé définitivement par le serveur alors que la
            // commande est encore relevée : ni réexécutée, ni renvoyée.
            if (CommandPolicy.ledgerRefused(cache.commandLedger, c.id)) continue
            // Déjà exécutée, compte rendu resté en route : on le renvoie, sans réexécuter.
            val known = CommandPolicy.ledgerGet(cache.commandLedger, c.id)
            val nowElapsed = BootClock.elapsedMs()
            val outcome = when {
                known != null -> known
                // Date limite passée (temps restant donné par le serveur, moins le temps
                // écoulé depuis la relève) : JAMAIS exécutée.
                CommandPolicy.isExpired(c.remainingMs, pulled.fetchedElapsedMs, nowElapsed) ->
                    CommandPolicy.Outcome.expired()
                // null : état transitoire (notification de supervision pas encore
                // affichée) ou désenrôlement en cours → la commande reste « reçue ».
                else -> apply(c, deviceId, CommandPolicy.remainingNow(c.remainingMs, pulled.fetchedElapsedMs, nowElapsed))
            } ?: continue
            if (known == null) {
                Unenrollment.ifStillEnrolled(deviceId) {
                    cache.commandLedger = CommandPolicy.ledgerPut(cache.commandLedger, c.id, outcome)
                } ?: return@withLock false
            }
            // Reçu : retiré. Refus définitif : gardé et marqué (la commande, encore
            // « reçue » pour le serveur, ne doit pas être réexécutée). Panne : gardé.
            val delivery = policyClient.reportCommand(c.id, outcome, pulled.legacy)
            if (delivery != CommandPolicy.Delivery.RETRY_LATER) {
                Unenrollment.ifStillEnrolled(deviceId) {
                    cache.commandLedger = CommandPolicy.ledgerAfterReport(cache.commandLedger, c.id, delivery)
                } ?: return@withLock false
            }
        }
        // S9 — le registre se vide par identifiant, INDÉPENDAMMENT de la relève : une
        // commande exécutée dont le compte rendu s'est perdu a pu être marquée
        // « expirée » par le serveur entre-temps (elle ne revient plus dans la
        // relève). Son compte rendu part quand même (le serveur accepte expired →
        // acked / failed) ; reçu ou refusé définitivement (55000 : déjà close), il
        // est retiré. Borné par relève ; à la première panne passagère, on s'arrête.
        val pulledIds = pulled.commands.mapTo(HashSet()) { it.id }
        val ledger = cache.commandLedger
        if (ledger != null) {
            val kept = CommandPolicy.ledgerForgetRefused(ledger, pulledIds)
            if (kept != ledger) {
                Unenrollment.ifStillEnrolled(deviceId) { cache.commandLedger = kept } ?: return@withLock false
            }
        }
        for ((id, outcome) in CommandPolicy.ledgerLeftovers(cache.commandLedger, pulledIds)) {
            if (policyClient.reportCommand(id, outcome, pulled.legacy) == CommandPolicy.Delivery.RETRY_LATER) break
            Unenrollment.ifStillEnrolled(deviceId) {
                cache.commandLedger = CommandPolicy.ledgerRemove(cache.commandLedger, id)
            } ?: return@withLock false
        }
        true
    }

    /**
     * Notifie les nouveaux messages du parent (visible) ; toucher la notification ouvre l'onglet
     * « Messages ». Rien n'est marqué « lu » ici : seul l'enfant qui ouvre l'onglet a lu.
     *
     * TRANSPARENCE (#2) : si les notifications sont désactivées (POST_NOTIFICATIONS
     * refusée, canal coupé), on NE notifie PAS, on N'AVANCE PAS le filigrane et on
     * le message n'est pas perdu : l'enfant le voit dans l'onglet « Messages », avec sa pastille.
     */
    suspend fun processMessages() {
        if (!store.isEnrolled) return
        if (!canNotify(CHANNEL)) return
        val msgs = policyClient.newParentMessages(store.messageWatermark)
        if (msgs.isEmpty()) return
        // LOT 36 — pendant un appel ou un SOS : sans bruit ni bandeau, comme la commande `message`.
        val channel = smallChannel(AttentionCoordinator.decideSmall(context, msgs.last().id, sound = null, CHANNEL))
        if (!canNotify(channel)) return
        for (m in msgs) notifyMessage(m.body, NotificationIds.parentMessage(m.id), channel)
        store.messageWatermark = msgs.last().createdAt
    }

    /** Canal d'un message en petit. */
    private fun smallChannel(small: AttentionPolicy.Small): String = when (small.channel) {
        AttentionPolicy.SmallChannel.SOUND -> CHANNEL
        AttentionPolicy.SmallChannel.QUIET -> CHANNEL_QUIET
        AttentionPolicy.SmallChannel.HIDDEN -> CHANNEL_SILENT
    }

    /** Les notifications sont-elles réellement affichables (app + [channel], celui qui servira) ? */
    private fun canNotify(channel: String): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = nm.getNotificationChannel(channel)
            if (ch != null && ch.importance == NotificationManager.IMPORTANCE_NONE) return false
        }
        return true
    }

    /** Applique la commande ; null = ne rien rapporter maintenant (transitoire). */
    private suspend fun apply(c: CommandPolicy.Command, deviceId: String, remainingMs: Long): CommandPolicy.Outcome? {
        if (c.type == "message" && AttentionPolicy.levelOf(c.payload) == AttentionPolicy.Level.IMPORTANT) {
            runCatching { AttentionCoordinator.awaitForeground(context) }
        }
        val serviceRunning = SupervisionService.foregroundActive
        // Écran de pause affichable ? (mode Standard : autorisation « superposition »).
        val canShowPause = runCatching { Settings.canDrawOverlays(context) }.getOrDefault(false)
        val message = CommandPolicy.messageOf(c.payload)
        return when (c.type) {
            // Écritures de cache / appels DPM : jamais après (ou pendant) un démontage.
            "pause" -> Unenrollment.ifStillEnrolled(deviceId) {
                val outcome = CommandPolicy.pauseOutcome(canShowPause, serviceRunning)
                if (CommandPolicy.appliesPause(outcome)) {
                    cache.startPause(CommandPolicy.pauseDurationMs(c.payload, remainingMs), message)
                }
                outcome
            }
            "resume" -> Unenrollment.ifStillEnrolled(deviceId) {
                cache.clearPause()
                CommandPolicy.Outcome.done(CommandPolicy.RESUMED)
            }
            // Appel téléphonique en cours (112 compris) : rien n'éteint ni ne recouvre
            // l'écran d'appel ; la commande reste « reçue » et est rejouée à la relève
            // suivante — mais pas sans fin : en repli, ou à moins de 30 s de la date
            // limite, échec rapporté au parent (CommandPolicy.lockCallDecision, tour 3 T4).
            "lock_now" -> when (
                CommandPolicy.lockCallDecision(
                    audioMode(), remainingMs, serviceRunning,
                    canLock = runCatching { reinforced.canLock() }.getOrDefault(false),
                )
            ) {
                CommandPolicy.LockCall.DEFER -> null
                CommandPolicy.LockCall.FAIL -> CommandPolicy.Outcome.failed(CommandPolicy.LOCK_IN_CALL)
                // Rien ne peut être posé (repli sans administrateur) : vraie raison, écran intact.
                CommandPolicy.LockCall.NOTHING_POSSIBLE ->
                    CommandPolicy.lockOutcome(screenLocked = false, canShowPauseScreen = canShowPause, serviceRunning = false)
                CommandPolicy.LockCall.PROCEED -> Unenrollment.ifStillEnrolled(deviceId) {
                    // Supervision arrêtée sans administrateur : RIEN n'est posé (S11).
                    val outcome = CommandPolicy.lockOutcome(lockScreen(), canShowPause, serviceRunning)
                    if (CommandPolicy.appliesPause(outcome)) cache.startPause(null, message)
                    outcome
                }
            }
            "ring" -> Unenrollment.ifStillEnrolled(deviceId) {
                // LOT 19 : la notification n'ouvre l'écran « Arrêter » par-dessus l'écran
                // verrouillé que si l'écran est éteint et que rien d'urgent n'est en cours.
                val fullScreen = runCatching { AttentionCoordinator.ringFullScreenAllowed(context) }.getOrDefault(false)
                val code = RingController.start(context, serviceRunning, commandId = c.id, fullScreenAllowed = fullScreen)
                if (code == CommandPolicy.RINGING) CommandPolicy.Outcome.done(code) else CommandPolicy.Outcome.failed(code)
            }
            // LOT 19 : le parent arrête la sonnerie depuis la console (rien de risqué : toujours permis).
            "ring_stop" -> {
                val wasRinging = RingController.stop(context, AttentionPolicy.RingStop.PARENT)
                CommandPolicy.Outcome.done(AttentionPolicy.ringStopResultCode(wasRinging))
            }
            "message" -> Unenrollment.ifStillEnrolled(deviceId) {
                val text = message ?: context.getString(R.string.parent_message_default)
                val sound = AttentionPolicy.soundOf(c.payload)
                // Disponible pour l'écran de pause si une pause est en cours (LOT 13a).
                cache.setPauseMessage(text)
                // En grand (superposition / plein écran), différé pendant un appel ou
                // l'écran d'urgence. Stockage chiffré indisponible : notification normale.
                val important = if (AttentionPolicy.levelOf(c.payload) == AttentionPolicy.Level.IMPORTANT) {
                    AttentionCoordinator.deliverImportant(context, c.id, text, sound)
                } else null
                if (important is AttentionCoordinator.Delivery.Accepted) {
                    CommandPolicy.Outcome.done(important.code)
                } else if (important is AttentionCoordinator.Delivery.NotDisplayable) {
                    CommandPolicy.Outcome.failed(CommandPolicy.NOTIFICATIONS_OFF)
                } else {
                    val small = AttentionCoordinator.decideSmall(context, c.id, sound, CHANNEL)
                    val channel = smallChannel(small)
                    if (canNotify(channel)) {
                        // Chaque message a SA notification : un second message ne remplace pas le
                        // premier dans le volet, et ne coupe pas son son (une mise à jour sans son l'arrête).
                        notifyMessage(text, NotificationIds.parentMessage(c.id), channel)
                        // Message Important dont la file sécurisée n'a pas pu s'ouvrir : simple
                        // notification, code propre (le parent ne lit pas « appli à mettre à jour »).
                        val code = if (important is AttentionCoordinator.Delivery.StorageUnavailable) {
                            AttentionPolicy.MESSAGE_NOTIFICATION_FALLBACK
                        } else {
                            CommandPolicy.MESSAGE_SHOWN
                        }
                        CommandPolicy.Outcome.done(AttentionPolicy.withSound(code, small.sound))
                    } else {
                        CommandPolicy.Outcome.failed(CommandPolicy.NOTIFICATIONS_OFF)
                    }
                }
            }
            // Supervision non visible : AUCUNE position. Le résultat dit pourquoi
            // (CommandPolicy.locateOutcome) ; notifications coupées → le parent est
            // aussi informé par le canal device_status.
            "locate" -> {
                val result = location?.checkInOnDemand()
                val notificationsAllowed = SupervisionService.notificationsAllowed(context)
                if (result == CheckInResult.SUPERVISION_NOT_VISIBLE && !notificationsAllowed) {
                    SupervisionSignal.reportNotificationsOff(context, store)
                }
                CommandPolicy.locateOutcome(result, SupervisionService.foregroundActive, notificationsAllowed)
                    // LOT 21 — l'enfant voit chaque demande de position exécutée.
                    ?.also { runCatching { LocateNotice.show(context, it.code) } }
            }
            // LOT 17 — « Actualiser maintenant » : relevé COMPLET immédiat (usage,
            // inventaire, appels — métadonnées —, état de l'appareil), jamais sans
            // notification de supervision visible (ReportRunner).
            // Revue B1 : le relevé tourne HORS du verrou des commandes (RefreshTracker) ;
            // son compte rendu part dès qu'il est prêt (nouvelle relève immédiate).
            "refresh_report" -> RefreshTracker.take(c.id) {
                val id = c.id
                refreshScope.launch {
                    val outcome = runCatching {
                        val result = ReportRunner.run(context, ReportTrigger.Reason.REFRESH_COMMAND)
                        CommandPolicy.refreshOutcome(
                            result.outcome, SupervisionService.foregroundActive, SupervisionService.notificationsAllowed(context),
                        )
                    }.getOrElse { CommandPolicy.Outcome.failed(CommandPolicy.REPORT_FAILED) }
                    RefreshTracker.complete(id, outcome)
                    if (outcome != null) runCatching { processPending() }
                }
            }
            // LOT 18 — « Mettre à jour maintenant » : lève l'attente après un ÉCHEC seulement
            // (UpdatePolicy.forceHonoured) ; le démarrage garde son délai aléatoire (3 à 30 min)
            // et attend toujours la fin d'un SOS ou d'un appel. Accusé normal dans tous les cas.
            "update_app" -> {
                AppUpdater.requestCheckNow()
                CommandPolicy.Outcome.done(CommandPolicy.UPDATE_CHECK_STARTED)
            }
            else -> CommandPolicy.Outcome.failed(CommandPolicy.UNSUPPORTED_COMMAND)
        }
    }

    /** Mode audio (appel en cours ?) ; illisible : normal. */
    private fun audioMode(): Int = runCatching {
        (context.getSystemService(Context.AUDIO_SERVICE) as AudioManager).mode
    }.getOrDefault(RingPolicy.MODE_NORMAL)

    /**
     * Verrouillage réel (administrateur de l'appareil). TRANSPARENCE : juste avant
     * lockNow(), une notification visible sur l'écran verrouillé dit à l'enfant que
     * ce sont ses parents qui ont verrouillé (pas une panne), et que le 112 reste
     * joignable. Retirée si le verrouillage échoue. Vrai = écran verrouillé.
     */
    private fun lockScreen(): Boolean {
        if (!runCatching { reinforced.canLock() }.getOrDefault(false)) return false
        runCatching { notifyLocked() }
        val locked = runCatching { reinforced.lockNow() }.getOrDefault(false)
        if (!locked) runCatching { notificationManager().cancel(LOCK_NOTIF_ID) }
        return locked
    }

    private fun notifyLocked() {
        val nm = notificationManager()
        ensureChannel(nm)
        val text = context.getString(R.string.lock_notification_text)
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(context.getString(R.string.lock_notification_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            // Contenu sans rien de personnel : affiché en entier sur l'écran verrouillé.
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setGroup(NotificationGroups.alert(LOCK_NOTIF_ID))
            .build()
        nm.notify(LOCK_NOTIF_ID, n)
    }

    private fun notificationManager(): NotificationManager =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun ensureChannel(nm: NotificationManager, channel: String = CHANNEL) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                when (channel) {
                    // LOT 36 — appel, SOS, composeur : ni son, ni vibration, ni bandeau, le message attend dans le volet.
                    CHANNEL_SILENT -> NotificationChannel(channel, context.getString(R.string.parent_messages_silent_channel), NotificationManager.IMPORTANCE_LOW).apply {
                        description = context.getString(R.string.parent_messages_silent_channel_description)
                        setSound(null, null)
                        enableVibration(false)
                    }
                    // 27/12/2026 — « Sans son » : le message s'affiche en bandeau, sans son ni vibration.
                    CHANNEL_QUIET -> NotificationChannel(channel, context.getString(R.string.parent_messages_quiet_channel), NotificationManager.IMPORTANCE_HIGH).apply {
                        description = context.getString(R.string.parent_messages_quiet_channel_description)
                        setSound(null, null)
                        enableVibration(false)
                    }
                    else -> NotificationChannel(channel, context.getString(R.string.parent_messages_channel), NotificationManager.IMPORTANCE_HIGH)
                },
            )
        }
    }

    private fun notifyMessage(message: String, notifId: Int, channel: String) {
        val nm = notificationManager()
        ensureChannel(nm, channel)
        // Téléphone déjà installé : l'ancien canal caché s'appelait comme le nouveau canal sans bruit.
        // Le recréer le renomme (Android garde l'importance et les choix de l'enfant).
        if (channel != CHANNEL_SILENT) ensureChannel(nm, CHANNEL_SILENT)
        fun parentMessage() = NotificationCompat.Builder(context, channel)
            .setSubText(context.getString(R.string.amana_supervision))
            .setContentTitle(context.getString(R.string.parent_message_title))
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setSmallIcon(R.drawable.ic_notification)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setGroup(CHANNEL)
            // Sans cela, toucher la notification la faisait disparaître sans rien ouvrir (26/12/2026).
            .setContentIntent(MainActivity.openMessages(context))
            .setAutoCancel(true)
        // Lot B7 : limite l'empilement des notifications de messages dans le volet (3 au plus).
        val dropped = synchronized(recentMessageNotifs) {
            recentMessageNotifs.remove(notifId)
            recentMessageNotifs.addLast(notifId)
            buildList {
                while (recentMessageNotifs.size > MAX_ACTIVE_MESSAGE_NOTIFS) add(recentMessageNotifs.removeFirst())
            }
        }
        for (oldId in dropped) runCatching { nm.cancel(oldId) }
        nm.notify(notifId, parentMessage().build())
        // Android 16 regroupe d'office deux messages : toucher SON groupe ouvrait l'accueil. Avec notre
        // résumé, muet, le groupe ouvre « Messages » ; Android le retire avec le dernier message.
        if (NotificationGroups.summaryNeeded(Build.VERSION.SDK_INT)) {
            val summary = parentMessage().setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            nm.notify(NotificationGroups.SUMMARY_TAG, CMD_MSG_NOTIF_ID, summary.build())
        }
    }

    private companion object {
        /** Une seule relève à la fois dans le processus (boucle du service, tâche de fond). */
        val processLock = Mutex()
        /** LOT 17 (revue B1) : relevés « Actualiser maintenant », hors du verrou des commandes. */
        val refreshScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        const val CHANNEL = "parent_messages"
        /** LOT 36 — tout message en petit reçu pendant un appel ou un SOS : ni bandeau, ni son. */
        const val CHANNEL_SILENT = "parent_messages_silent"
        /** 27/12/2026 — « Sans son », ou trop tôt après un autre son : bandeau, sans son ni vibration. */
        const val CHANNEL_QUIET = "parent_messages_quiet"
        // Plages d'ID DISJOINTES : la commande `message` (one-shot) a son ID dédié,
        // les messages sondés occupent [3000,3999] via un hash stable de leur id.
        const val CMD_MSG_NOTIF_ID = NotificationIds.PARENT_MESSAGE_COMMAND
        /** Plafond d'empilement des notifications de messages (Lot B7). */
        const val MAX_ACTIVE_MESSAGE_NOTIFS = 3
        val recentMessageNotifs = ArrayDeque<Int>()
        /** « Tes parents ont verrouillé l'écran » (registre unique : NotificationIds). */
        const val LOCK_NOTIF_ID = NotificationIds.SCREEN_LOCKED
    }
}
