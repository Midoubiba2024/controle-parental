package fr.controleparental.child.location

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.Config
import fr.controleparental.child.MainActivity
import fr.controleparental.child.R
import fr.controleparental.child.data.DeviceStatusCollector
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext

/**
 * LOT 3 — Orchestration de la localisation côté appareil enfant, pilotée par la
 * boucle du service de supervision (SupervisionService).
 *
 * Responsabilités :
 *   * Relevés PÉRIODIQUES à cadence adaptative (si mode = periodic), pilotés par
 *     le réglage parent (location_settings) — graduation par âge.
 *   * Check-in À LA DEMANDE (commande 'locate', D2) — un relevé ponctuel.
 *   * Diffusion LIVE pendant un SOS (E2), BORNÉE dans le temps (MAX_SOS_LIVE_MS).
 *   * Alerte BATTERIE FAIBLE + dernière position connue (D7).
 *
 * MINIMISATION & TRANSPARENCE : on ne capte une position que lorsque c'est utile ;
 * la notification de supervision reste affichée ; rien n'est occulte.
 */
class LocationCoordinator(context: Context) {

    private val appContext = context.applicationContext
    private val client = LocationClient(appContext)
    private val store = SupervisionStore(appContext)
    private val repo = LocationRepository(store)
    private val geofences = GeofenceManager(appContext)

    // Dernier réglage CONNU (lu ou mémorisé) ; null = jamais lu. Pour les positions,
    // on retombe sur DEFAULT (check-in seulement) ; pour les zones, on ÉCHOUE FERMÉ.
    @Volatile private var known: LocationRepository.Settings? = null
    private val settings: LocationRepository.Settings
        get() = known ?: LocationRepository.Settings.DEFAULT

    private suspend fun refreshSettings(): LocationRepository.Settings {
        known = runCatching { repo.settings() }.getOrNull() ?: known ?: repo.cachedSettings()
        return settings
    }

    /** Les zones doivent-elles être enregistrées ? (réglage inconnu → non). */
    private fun shouldRegisterZones(): Boolean = GeofencePolicy.shouldRegister(
        hasFineLocation = client.hasFine(),
        hasBackgroundLocation = client.hasBackground(),
        geofenceAlertsEnabled = known?.geofenceAlertsEnabled ?: false,
    )

    /**
     * LOT 13d (S5) — une position peut-elle être demandée MAINTENANT ? Avec la
     * position « pendant l'utilisation » seulement, il faut l'app à l'écran ou un
     * service avec un accès effectif (SupervisionService.locationAccessEffective).
     */
    private fun access(): LocationAccess.Access = LocationAccess.classify(
        hasPermission = client.hasAnyLocationPermission(),
        hasBackground = client.hasBackground(),
        appVisibleNow = SupervisionService.appOnScreen(appContext),
        fgsLocationEffective = SupervisionService.locationAccessEffective,
    )

    private var lastPeriodicMs = 0L
    private var lastSosPollMs = 0L
    private var lastSosFixMs = 0L
    // Épisode SOS actif côté serveur (id) ; null si aucun. Diffusé seulement s'il
    // est le SOS local (SosWindow).
    private var sosId: String? = null
    // LOT 14 — suivi de l'ÉTAT (lecture seule) des SOS locaux hors fenêtre de
    // diffusion, jusqu'à SosDelivery.FOLLOW_MAX_MS : SOS clos, trop ancien, inconnu
    // du serveur, ou « Aide en route » déjà montrée → plus suivi (SosFollow.settled ;
    // mémoire du processus).
    private val followDone = HashSet<String>()
    private var lastFollowPollMs = 0L
    // SOS locaux dans leur fenêtre de diffusion à ce passage (lus par handleSos).
    private var inWindowIds: Set<String> = emptySet()
    // Dernier état lu de chaque SOS de la fenêtre (présent / clos ou jamais créé /
    // erreur) : un SOS lu clos ou inconnu du serveur ne garde pas le wake lock.
    private val lastRow = HashMap<String, SosChoice.RowState>()
    // SOS hors fenêtre dont une lecture réussie DANS CE PROCESSUS a confirmé le suivi.
    private val followConfirmed = HashSet<String>()
    // Début du suivi hors fenêtre dans ce processus (temps écoulé), par SOS : borne
    // les relectures en échec (SosFollow.stopAfterReadError).
    private val followSince = HashMap<String, Long>()
    // Un SOS diffusable non clos / un SOS hors fenêtre encore à suivre (wake lock).
    private var liveOpen = false
    private var followPending = false
    // Un appel du suivi a échoué à ce passage : les suivants attendent le prochain
    // passage (au plus un délai d'attente réseau par passage de la boucle).
    private var sosNetDown = false
    private var nextAckTryMs = 0L

    // Mémoire locale du suivi (survit au processus : heure de déclenchement,
    // « Aide en route » en attente ou vue) et état réel de l'écran (P3).
    private val follow = SosFollowStore(appContext)
    private val screen = SosScreen(appContext)

    private val power = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
    // P4 — processeur gardé éveillé pendant le suivi d'un SOS non clos : sans lui, la
    // boucle (~3 s) s'arrête écran éteint et « Aide en route » peut ne jamais
    // arriver. Partiel (écran non concerné), BORNÉ (SosFollow.WAKE_LOCK_TIMEOUT_MS),
    // renouvelé tant que le suivi continue, relâché à sa fin ou à l'arrêt de la boucle.
    private val followLock: PowerManager.WakeLock? = runCatching {
        power?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)?.apply { setReferenceCounted(false) }
    }.getOrNull()
    @Volatile private var lockRenewAt = 0L
    @Volatile private var watchedLoop: Job? = null

    private var rebootChecked = false

    /** Rafraîchit le réglage de partage + ré-enregistre les geofences si besoin. */
    suspend fun onSync() {
        refreshSettings()
        // Re-register seulement si les zones ont changé ; tout retirer si les alertes
        // de zones sont désactivées (réglage séparé du partage de position).
        runCatching { geofences.sync(shouldRegisterZones()) }
    }

    /** Ré-enregistrement COMPLET des geofences après reboot (les geofences OS ne
     *  survivent pas au redémarrage). Appelé par BootReceiver (borné). */
    suspend fun registerGeofencesAfterBoot() {
        refreshSettings()
        runCatching { geofences.sync(shouldRegisterZones(), force = true) }
    }

    /** Appelé à chaque tick de la boucle (~3 s). Gère SOS live + relevé périodique. */
    suspend fun onTick() {
        attachToLoop()
        val now = System.currentTimeMillis()
        // Cadences du SOS en temps ÉCOULÉ : un recul de l'horloge murale ne les fige pas.
        val elapsed = BootClock.elapsedMs()
        sosNetDown = false
        try {
            handleSos(elapsed)
            followOutsideWindow(elapsed, now)
            confirmHelpShown(elapsed, now)
        } finally {
            holdCpuForSos(elapsed, now)
        }
        handlePeriodic(now)
    }

    private suspend fun handleSos(now: Long) {
        // Diffusion SEULEMENT pour le SOS déclenché sur CET appareil par l'enfant,
        // et BORNÉE en temps écoulé (T1) : une ligne repassée en « active » côté
        // serveur ne déclenche jamais de suivi en direct. Au-delà de la fenêtre,
        // l'épisode reste ouvert jusqu'à clôture, mais plus de captation.
        // Sans SOS local (courant ou précédent) dans sa fenêtre : aucune requête.
        val boot = BootClock.bootCount(appContext)
        val nowElapsed = BootClock.elapsedMs()
        // LOT 13d — après un REDÉMARRAGE, le SOS local est recalé sur le nouveau
        // démarrage pour le temps RESTANT de sa fenêtre (jamais plus).
        resumeAfterReboot(boot, nowElapsed, now)
        fun inWindow(s: SupervisionStore.LocalSos?) = s != null && SosWindow.isLive(
            rowId = s.id, localId = s.id, localBoot = s.boot, currentBoot = boot,
            startedElapsedMs = s.startedElapsedMs, nowElapsedMs = nowElapsed, maxMs = MAX_SOS_LIVE_MS,
        )
        val current = store.localSos?.takeIf { inWindow(it) }
        val previous = store.localSosPrevious?.takeIf { inWindow(it) && it.id != current?.id }
        // Lus ici ; suivis par followOutsideWindow une fois sortis de la fenêtre.
        inWindowIds = setOfNotNull(current?.id, previous?.id)
        liveOpen = inWindowIds.any { SosFollow.liveKeepsAwake(lastRow[it]) }
        sosLiveOpen = liveOpen
        if (current == null && previous == null) { sosId = null; updateSosNotice(null, null); return }
        // État de CES SOS (clos ? jamais créé ?), à cadence modérée. Erreur réseau :
        // on garde le choix courant ; ligne courante absente : relais du précédent (V2).
        if (now - lastSosPollMs >= SOS_POLL_MS) {
            lastSosPollMs = now
            val cr = current?.let { readSos(it.id) }
            val cs = cr?.let(SosDelivery::rowState) ?: SosChoice.RowState.ABSENT
            // LOT 14 (P10) : le précédent est lu aussi quand le courant existe, tant
            // qu'il reste à annoncer à l'enfant (« Aide en route » sur le premier SOS).
            val pr = previous?.takeIf { SosFollow.readPrevious(cs, it.id in followDone) }?.let { readSos(it.id) }
            val ps = pr?.let(SosDelivery::rowState)
            sosId = SosChoice.next(current?.id, cs, previous?.id, ps, kept = sosId)
            if (current != null) lastRow[current.id] = cs
            if (previous != null && ps != null) lastRow[previous.id] = ps
            // LOT 14 : la réponse des parents est annoncée à l'enfant par une notification.
            if (current != null && cr is SosDelivery.Read.Ok) notifySosProgress(current.id, cr.snapshot)
            if (previous != null && pr is SosDelivery.Read.Ok) notifySosProgress(previous.id, pr.snapshot)
            // SOS lu clos ou inconnu du serveur à l'instant : wake lock relâché dès ce passage.
            liveOpen = inWindowIds.any { SosFollow.liveKeepsAwake(lastRow[it]) }
            sosLiveOpen = liveOpen
        }
        val active = sosId
        // Toujours un SOS LOCAL encore dans sa fenêtre.
        if (active == null || (active != current?.id && active != previous?.id)) {
            updateSosNotice(null, null)
            return
        }
        if (now - lastSosFixMs < SOS_FIX_MS) return
        lastSosFixMs = now
        // Temps consommé mémorisé à chaque relevé : sert à la reprise après redémarrage.
        current?.let { c ->
            if (c.id == active) store.localSos = c.copy(consumedMs = (nowElapsed - c.startedElapsedMs).coerceAtLeast(0L))
        }
        // S5 — SOS repris sans accès possible à la position (après un redémarrage,
        // une mise à jour ou une relance, avec la position « pendant l'utilisation »
        // seulement) : le SOS reste actif, mais on ne tente pas un relevé voué à
        // l'échec ; on le DIT à l'enfant (une fois par épisode : « ouvre
        // l'application »). Le parent voit dans la console qu'aucune position
        // n'arrive pour ce SOS. Dès que l'enfant ouvre l'app, le service est relancé
        // avec l'accès et la diffusion reprend.
        val access = access()
        updateSosNotice(access, active)
        if (access != LocationAccess.Access.OK) return
        // LOT 17b : relevé frais, sinon repli HONNÊTE (dernière position d'un fournisseur
        // du système, datée de son vrai instant de relevé, captée après l'appairage).
        val fix = client.sosFix(store.enrolledAt) ?: return
        repo.insertFix(fix.location, source = "sos", batteryLevel = batteryLevel(), capturedAtMs = fix.capturedAtMs)
    }

    /**
     * Lecture de l'état d'un SOS (requête HTTP bornée à 8 s ; un rafraîchissement du
     * jeton, s'il le faut, ne l'est pas) ; rien après un échec à ce passage.
     */
    private suspend fun readSos(id: String): SosDelivery.Read {
        if (sosNetDown) return SosDelivery.Read.Error
        val r = runCatching { repo.sosDeliveryState(id) }.getOrDefault(SosDelivery.Read.Error)
        if (r == SosDelivery.Read.Error) sosNetDown = true
        return r
    }

    /**
     * Suivi de l'état des SOS locaux HORS de la fenêtre de diffusion (au-delà de
     * 15 min, ou après un redémarrage) : un parent qui répond tard atteint encore
     * l'enfant. Lecture seule de SON SOS (aucune collecte, aucune position). Les SOS
     * de la fenêtre ([inWindowIds]) sont lus par la boucle de diffusion.
     * [now] : temps écoulé ; [nowWall] : heure murale (âge de repli après un redémarrage).
     */
    private suspend fun followOutsideWindow(now: Long, nowWall: Long) {
        val locals = listOfNotNull(store.localSos, store.localSosPrevious)
            .distinctBy { it.id }.filter { it.id !in inWindowIds && it.id !in followDone }
        val boot = BootClock.bootCount(appContext)
        fun sameBootAge(s: SupervisionStore.LocalSos) = SosFollow.sameBootAge(s.boot, boot, s.startedElapsedMs, now)
        // Wake lock : seulement un SOS dont l'âge est mesuré dans ce démarrage, ou dont
        // une lecture réussie dans ce processus a confirmé le suivi — jamais un ancien
        // SOS d'avant un redémarrage que personne n'a pu relire (pas de réseau).
        fun keepsAwake(s: SupervisionStore.LocalSos) =
            SosFollow.followKeepsAwake(sameBootAge = sameBootAge(s) != null, confirmedByRead = s.id in followConfirmed)
        followPending = locals.any { keepsAwake(it) }
        if (locals.isEmpty() || now - lastFollowPollMs < SOS_POLL_MS) return
        lastFollowPollMs = now
        for (sos in locals) {
            if (sosNetDown) break                      // réseau en échec : passage suivant
            val id = sos.id
            // Âge local : temps écoulé dans ce démarrage, sinon heure murale mémorisée au
            // déclenchement (SosFollowStore) ; inconnu sinon.
            val localAge = SosFollow.localAge(sameBootAge(sos), nowWall, follow.startOf(id, nowWall))
            val since = followSince.getOrPut(id) { now }
            when (val r = readSos(id)) {
                is SosDelivery.Read.Ok -> {
                    if (!SosDelivery.followable(r.snapshot, localAge)) { followDone += id; continue }
                    followConfirmed += id
                    notifySosProgress(id, r.snapshot)
                }
                SosDelivery.Read.Absent -> followDone += id
                // Réessayé au prochain passage, jamais au-delà de FOLLOW_MAX_MS (P11).
                SosDelivery.Read.Error ->
                    if (SosFollow.stopAfterReadError(localAge, now - since)) followDone += id
            }
        }
        followPending = locals.any { it.id !in followDone && keepsAwake(it) }
    }

    /**
     * Notification visible pour l'enfant quand ses parents ont VU son SOS, puis
     * quand ils ont répondu « Aide en route » — une fois par étape et par SOS, sauf
     * si l'écran l'a déjà montré au premier plan ([SosNotifier.alreadyShown]).
     * « Aide en route » n'est signalée au serveur qu'après un affichage que l'enfant
     * a pu voir (P3, [evaluateWaitingHelp], SosFollow.childCanSee) : notification
     * postée ou encore affichée pendant qu'il peut la voir ; notification touchée ou
     * bandeau lisible dans l'application.
     */
    private fun notifySosProgress(id: String, snapshot: SosDelivery.Snapshot) {
        follow.signalHelpOnce(id, snapshot) { SosNotifier.vibrateHelp(appContext, screen) }
        val stage = SosDelivery.stage(snapshot)
        val help = stage == SosDelivery.Stage.HELP_COMING
        if (help && snapshot.ackShown) {
            // Déjà confirmé au serveur lors d'un affichage réel : rien à refaire.
            SosNotifier.markShown(id, stage)
            follow.removeSeen(id)
            follow.removeWaiting(id)
        } else if ((stage == SosDelivery.Stage.SEEN || help) && !SosNotifier.alreadyShown(id, stage)) {
            if (help && (follow.hasSeen(id) || (follow.hasWaiting(id) && SosNotifier.isShowing(appContext, id) == true))) {
                // Postée par un processus précédent (vue, ou toujours affichée et en
                // attente) : pas de seconde alerte ; la mémoire locale fait le reste.
                SosNotifier.markShown(id, stage)
            } else {
                if (!SosNotifier.show(appContext, id, stage)) return    // réessayé au prochain passage
                SosNotifier.markShown(id, stage)
                if (help) {
                    val nowWall = System.currentTimeMillis()
                    // Tout juste postée : affichée ; vue seulement si l'enfant peut la voir.
                    when (SosFollow.notificationAck(screen.childCanSee(), notificationShowing = true, sincePostedMs = 0L)) {
                        SosFollow.AckStep.SEND -> follow.markSeen(id, nowWall)
                        SosFollow.AckStep.WAIT -> follow.markWaiting(id, nowWall)
                        SosFollow.AckStep.DROP -> Unit
                    }
                }
            }
        }
        val helpDisplayed = SosNotifier.alreadyShown(id, SosDelivery.Stage.HELP_COMING)
        if (SosFollow.settled(stage, helpDisplayed, snapshot.ackShown)) followDone += id
    }

    /**
     * P3 — Notifications « Aide en route » en attente (mémoire locale : elles
     * survivent au processus) : « vues » dès que l'enfant PEUT les voir
     * (SosScreen.childCanSee : écran principal allumé, aucun appel, déverrouillé,
     * pas d'économiseur ni de « Ne pas déranger ») et qu'elles sont toujours
     * affichées ; disparues avant : oubliées. Appelée à chaque passage de la boucle
     * ET, sans attendre, quand l'écran s'allume, se déverrouille ou quitte
     * l'économiseur (récepteur, fil principal). Aucune requête réseau.
     */
    private fun evaluateWaitingHelp() {
        val nowWall = System.currentTimeMillis()
        val waiting = follow.waiting(nowWall)
        if (waiting.isEmpty()) return
        val canSee = screen.childCanSee()
        for ((id, postedAt) in waiting) {
            // Rien ne peut être vu : inutile de regarder la liste des notifications.
            val showing = if (canSee) SosNotifier.isShowing(appContext, id) else null
            when (SosFollow.notificationAck(canSee, showing, nowWall - postedAt)) {
                SosFollow.AckStep.SEND -> {
                    follow.markSeen(id, nowWall)
                    follow.removeWaiting(id)
                }
                SosFollow.AckStep.DROP -> follow.removeWaiting(id)
                SosFollow.AckStep.WAIT -> Unit
            }
        }
    }

    /** Affiche, garde ou retire l'avis « SOS sans position » (LocationAccess.sosNotice). */
    private fun updateSosNotice(access: LocationAccess.Access?, episode: String?) {
        when (LocationAccess.sosNotice(access, episode, sosNoticeEpisode, sosNoticeShown)) {
            LocationAccess.SosNotice.NONE -> Unit
            LocationAccess.SosNotice.CANCEL -> {
                runCatching { notificationManager().cancel(SOS_NOTICE_ID) }
                sosNoticeShown = false
            }
            LocationAccess.SosNotice.SHOW -> {
                runCatching { showSosNotice(noPermission = access == LocationAccess.Access.NO_PERMISSION) }
                sosNoticeEpisode = episode
                sosNoticeShown = true
            }
        }
    }

    /**
     * P3 — « Aide en route affichée » : les « vues » (notification vue, notification
     * touchée, carte SOS lisible ; mémoire locale, FOLLOW_MAX_MS au plus) sont
     * signalées au serveur (`sos_ack_shown`), réessayées toutes les [ACK_RETRY_MS].
     */
    private suspend fun confirmHelpShown(nowElapsed: Long, nowWall: Long) {
        evaluateWaitingHelp()
        val seen = follow.seen(nowWall)
        if (seen.isEmpty() || sosNetDown || nowElapsed < nextAckTryMs) return
        for (id in seen.keys) {
            if (runCatching { repo.sosAckShown(id) }.getOrDefault(false)) {
                follow.removeSeen(id)
            } else {
                nextAckTryMs = nowElapsed + ACK_RETRY_MS
                sosNetDown = true
                break
            }
        }
    }

    /** P4 — prend, renouvelle ou relâche le wake lock du suivi (SosFollow.keepAwake). */
    private fun holdCpuForSos(nowElapsed: Long, nowWall: Long) {
        val keep = SosFollow.keepAwake(
            liveOpen = liveOpen,
            followPending = followPending,
            notificationsAllowed = followPending && SosNotifier.canNotify(appContext),
            // Confirmation à envoyer : quelques minutes au plus (hors ligne, elle reste
            // mémorisée et réessayée quand le processeur tourne).
            ackToSend = follow.seen(nowWall).values.any { SosFollow.ackKeepsAwake(nowWall, it) },
        )
        if (keep) acquireFollowLock(nowElapsed) else releaseFollowLock()
    }

    private fun acquireFollowLock(nowElapsed: Long) {
        val lock = followLock ?: return
        runCatching {
            if (SosFollow.renewWakeLock(lock.isHeld, nowElapsed, lockRenewAt)) {
                lock.acquire(SosFollow.WAKE_LOCK_TIMEOUT_MS)
                lockRenewAt = nowElapsed + SosFollow.WAKE_LOCK_RENEW_MS
            }
        }
    }

    private fun releaseFollowLock() {
        val lock = followLock ?: return
        runCatching { if (lock.isHeld) lock.release() }
    }

    /**
     * Lié à la boucle du service : le service n'appelle aucune méthode d'arrêt du
     * coordinateur, mais [onTick] tourne dans la coroutine de sa boucle. Au premier
     * passage, le récepteur d'écran (SosScreen) est posé ; quand cette coroutine se
     * termine (service détruit : portée annulée ; boucle arrêtée après un
     * désappairage), le wake lock est relâché et le récepteur retiré. Sinon, le
     * délai du wake lock le borne.
     */
    private suspend fun attachToLoop() {
        val job = currentCoroutineContext()[Job] ?: return
        if (job === watchedLoop) return
        watchedLoop = job
        screen.register { runCatching { evaluateWaitingHelp() } }
        job.invokeOnCompletion {
            if (watchedLoop === job) {
                releaseFollowLock()
                screen.unregister()
            }
        }
    }

    private fun notificationManager(): NotificationManager =
        appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun showSosNotice(noPermission: Boolean) {
        val nm = notificationManager()
        nm.createNotificationChannel(
            NotificationChannel(
                SOS_NOTICE_CHANNEL, appContext.getString(R.string.sos_no_position_channel), NotificationManager.IMPORTANCE_HIGH,
            ),
        )
        val open = PendingIntent.getActivity(
            appContext, 0, Intent(appContext, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        val text = appContext.getString(
            if (noPermission) R.string.sos_no_position_permission_text else R.string.sos_no_position_text,
            Config.EMERGENCY_NUMBER,
        )
        val n = NotificationCompat.Builder(appContext, SOS_NOTICE_CHANNEL)
            .setSubText(appContext.getString(R.string.amana_supervision))
            .setContentTitle(appContext.getString(R.string.sos_no_position_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_notification)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setContentIntent(open)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setGroup(NotificationGroups.alert(SOS_NOTICE_ID))
            .build()
        nm.notify(SOS_NOTICE_ID, n)
    }

    /**
     * Recale les SOS locaux (courant et précédent) enregistrés AVANT le dernier
     * redémarrage. Hors fenêtre ou non mesurable : inchangés (ils restent « non
     * diffusables », comme avant ce lot).
     */
    private fun resumeAfterReboot(boot: Int, nowElapsed: Long, nowWall: Long) {
        // Une seule fois par processus : un redémarrage crée toujours un processus neuf.
        if (rebootChecked) return
        rebootChecked = true
        fun rebase(s: SupervisionStore.LocalSos?): SupervisionStore.LocalSos? {
            if (s == null) return null
            val start = SosWindow.resumeAfterReboot(
                localBoot = s.boot, currentBoot = boot, consumedMs = s.consumedMs,
                startedWallMs = s.startedWallMs, nowWallMs = nowWall, nowElapsedMs = nowElapsed,
                maxMs = MAX_SOS_LIVE_MS,
            ) ?: return null
            return s.copy(boot = boot, startedElapsedMs = start, consumedMs = nowElapsed - start)
        }
        runCatching {
            rebase(store.localSos)?.let { store.localSos = it }
            rebase(store.localSosPrevious)?.let { store.localSosPrevious = it }
        }
    }

    private suspend fun handlePeriodic(now: Long) {
        val s = settings
        if (!s.enabled || s.mode != "periodic") return
        // Collecte : jamais sans notification de supervision visible (LOT 12b).
        // Échec fermé, rien en file ; le relevé part dès que la notification revient.
        if (!SupervisionService.supervisionVisible(appContext)) return
        val intervalMs = s.periodicIntervalSec.coerceAtLeast(MIN_PERIODIC_INTERVAL_SEC) * 1000L
        if (now - lastPeriodicMs < intervalMs) return
        lastPeriodicMs = now
        // S5 : pas de relevé voué à l'échec (service sans accès, app fermée).
        if (access() != LocationAccess.Access.OK) return
        val loc = client.currentFix(highAccuracy = s.highAccuracy) ?: return
        repo.insertFix(loc, source = "periodic", batteryLevel = batteryLevel())
    }

    /** Check-in ponctuel (commande 'locate', D2). */
    suspend fun checkInOnDemand(): CheckInResult {
        // Collecte demandée par le parent : jamais sans notification de supervision
        // visible (LOT 12b). L'appelant (CommandExecutor) laisse alors la commande
        // en attente si l'état est transitoire, sinon rapporte l'échec et sa raison.
        if (!SupervisionService.supervisionVisible(appContext)) return CheckInResult.SUPERVISION_NOT_VISIBLE
        // On RECHARGE le réglage (il a pu changer) et on RESPECTE le choix du
        // parent : si le partage est désactivé (off / !enabled), on ne remonte
        // AUCUNE position — cohérent avec l'écran « mes données » qui dit alors
        // « partage désactivé ». Le SOS enfant (child-initiated) reste, lui,
        // toujours autorisé par un autre chemin.
        val s = refreshSettings()
        if (!s.enabled || s.mode == "off") return CheckInResult.SHARING_OFF
        // LOT 13d : chaque cas où rien ne part est distingué, pour que la console
        // l'explique au parent au lieu d'afficher une commande « appliquée ».
        // S5 : position « pendant l'utilisation » seulement et service relancé sans
        // accès (redémarrage, mise à jour, relance automatique), app fermée : on ne
        // tente pas un relevé voué à l'échec (qui serait annoncé à tort
        // « localisation impossible ») ; le parent apprend que l'enfant doit ouvrir
        // l'application (NEEDS_APP_OPEN).
        LocationAccess.checkInBlocked(access())?.let { return it }
        // Lot B4 : « Demander la position » utilise toujours le GPS précis.
        val loc = client.currentFix(highAccuracy = true) ?: return CheckInResult.NO_FIX
        val sent = repo.insertFix(loc, source = "on_demand", batteryLevel = batteryLevel())
        return if (sent) CheckInResult.SENT else CheckInResult.UPLOAD_FAILED
    }

    /** Batterie faible (D7) : remonte la dernière position + une alerte. Respecte
     *  le réglage de partage (pas de position si désactivé). */
    suspend fun onBatteryLow() {
        // Collecte automatique (position + alerte) : jamais sans supervision visible.
        if (!SupervisionService.supervisionVisible(appContext)) return
        val s = refreshSettings()
        if (!s.enabled || s.mode == "off") return
        val battery = batteryLevel()
        // LOT 17b : relevé FRAIS seulement (currentFix : borne de 30 s, provenance
        // vérifiée). La dernière position du fournisseur fusionné peut être ré-horodatée
        // (S09.2) : elle n'est plus jointe telle quelle. S5 : sans accès effectif, pas de
        // relevé voué à l'échec ; l'alerte part quand même.
        val loc = if (access() == LocationAccess.Access.OK) client.currentFix(highAccuracy = false) else null
        if (loc != null) repo.insertFix(loc, source = "periodic", batteryLevel = battery)
        repo.insertSafetyAlert("low_battery", battery)
    }

    private fun batteryLevel(): Int? = runCatching {
        DeviceStatusCollector(appContext).collect().batteryLevel
    }.getOrNull()

    companion object {
        private const val SOS_POLL_MS = 15_000L     // vérif de l'état SOS
        private const val SOS_FIX_MS = 12_000L      // cadence de diffusion live pendant SOS
        private const val ACK_RETRY_MS = 15_000L    // nouvel essai du signal « Aide en route affichée »
        // Étiquette explicite du wake lock du suivi SOS (visible dans les outils système).
        private const val WAKE_LOCK_TAG = "controleparental:sos-follow"

        // S5 — avis « SOS sans position » (un par épisode), état du processus.
        private const val SOS_NOTICE_CHANNEL = "sos_status"
        private const val SOS_NOTICE_ID = NotificationIds.SOS_NOTICE
        @Volatile private var sosNoticeEpisode: String? = null
        // Vrai au départ : un avis laissé par un processus précédent est retiré au
        // premier passage s'il n'est plus vrai (une seule annulation).
        @Volatile private var sosNoticeShown = true
        // Lues aussi par l'écran « mes données » : le texte affiché à l'enfant suit
        // le comportement réel.
        const val MAX_SOS_LIVE_MS = 15 * 60_000L  // diffusion bornée à 15 min
        /**
         * LOT 18 — Un SOS de cet appareil est-il EN COURS (dans sa fenêtre de diffusion
         * et non lu clos par le serveur) ? null = pas encore évalué dans ce processus.
         * Lu par AppUpdater : jamais de mise à jour pendant un SOS ; mais un SOS clos
         * par le parent ne la retarde plus.
         */
        @Volatile var sosLiveOpen: Boolean? = null
            private set
        const val MIN_PERIODIC_INTERVAL_SEC = 60  // plancher du relevé périodique (LOT 17 : 1 min, migration 0057)

        /** Intervalle réellement appliqué au relevé périodique, en minutes (arrondi). */
        fun periodicIntervalMinutes(intervalSec: Int): Int =
            (intervalSec.coerceAtLeast(MIN_PERIODIC_INTERVAL_SEC) + 30) / 60
    }
}
