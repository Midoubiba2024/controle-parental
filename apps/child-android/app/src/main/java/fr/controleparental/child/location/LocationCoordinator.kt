package fr.controleparental.child.location

import android.content.Context
import fr.controleparental.child.data.DeviceStatusCollector
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService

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

    private var lastPeriodicMs = 0L
    private var lastSosPollMs = 0L
    private var lastSosFixMs = 0L
    // Épisode SOS actif côté serveur (id) ; null si aucun. Diffusé seulement s'il
    // est le SOS local (SosWindow).
    private var sosId: String? = null
    // LOT 14 — suivi de l'ÉTAT (lecture seule) des SOS locaux hors fenêtre de
    // diffusion, jusqu'à SosDelivery.FOLLOW_MAX_MS : SOS clos, trop ancien ou
    // inconnu du serveur → plus suivi (mémoire du processus).
    private val followDone = HashSet<String>()
    private var lastFollowPollMs = 0L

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
        val now = System.currentTimeMillis()
        // Cadences du SOS en temps ÉCOULÉ : un recul de l'horloge murale ne les fige pas.
        handleSos(BootClock.elapsedMs())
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
        fun inWindow(s: SupervisionStore.LocalSos?) = s != null && SosWindow.isLive(
            rowId = s.id, localId = s.id, localBoot = s.boot, currentBoot = boot,
            startedElapsedMs = s.startedElapsedMs, nowElapsedMs = nowElapsed, maxMs = MAX_SOS_LIVE_MS,
        )
        val current = store.localSos?.takeIf { inWindow(it) }
        val previous = store.localSosPrevious?.takeIf { inWindow(it) && it.id != current?.id }
        followOutsideWindow(now, setOfNotNull(current?.id, previous?.id))
        if (current == null && previous == null) { sosId = null; return }
        // État de CES SOS (clos ? jamais créé ?), à cadence modérée. Erreur réseau :
        // on garde le choix courant ; ligne courante absente : relais du précédent (V2).
        if (now - lastSosPollMs >= SOS_POLL_MS) {
            lastSosPollMs = now
            val cr = current?.let { readSos(it.id) }
            val cs = cr?.let(SosDelivery::rowState) ?: SosChoice.RowState.ABSENT
            val pr = if (cs == SosChoice.RowState.ABSENT && previous != null) readSos(previous.id) else null
            val ps = pr?.let(SosDelivery::rowState)
            sosId = SosChoice.next(current?.id, cs, previous?.id, ps, kept = sosId)
            // LOT 14 : la réponse des parents atteint l'enfant même écran fermé.
            if (current != null && cr is SosDelivery.Read.Ok) notifySosProgress(current.id, cr.snapshot)
            if (previous != null && pr is SosDelivery.Read.Ok) notifySosProgress(previous.id, pr.snapshot)
        }
        val active = sosId ?: return
        // Toujours un SOS LOCAL encore dans sa fenêtre.
        if (active != current?.id && active != previous?.id) return
        if (now - lastSosFixMs < SOS_FIX_MS) return
        lastSosFixMs = now
        val loc = client.currentFix(highAccuracy = true) ?: return
        repo.insertFix(loc, source = "sos", batteryLevel = batteryLevel())
    }

    private suspend fun readSos(id: String): SosDelivery.Read =
        runCatching { repo.sosDeliveryState(id) }.getOrDefault(SosDelivery.Read.Error)

    /**
     * Suivi de l'état des SOS locaux HORS de la fenêtre de diffusion (au-delà de
     * 15 min, ou après un redémarrage) : un parent qui répond tard atteint encore
     * l'enfant. Lecture seule de SON SOS (aucune collecte, aucune position).
     * [inWindow] : SOS déjà lus par la boucle de diffusion.
     */
    private suspend fun followOutsideWindow(now: Long, inWindow: Set<String>) {
        if (now - lastFollowPollMs < SOS_POLL_MS) return
        val boot = BootClock.bootCount(appContext)
        val locals = listOfNotNull(store.localSos, store.localSosPrevious)
            .distinctBy { it.id }.filter { it.id !in inWindow && it.id !in followDone }
        if (locals.isEmpty()) return
        lastFollowPollMs = now
        for (sos in locals) {
            val id = sos.id
            // Âge local connu seulement dans le même démarrage.
            val localAge = if (sos.boot == boot) (now - sos.startedElapsedMs).coerceAtLeast(0L) else null
            when (val r = readSos(id)) {
                is SosDelivery.Read.Ok -> {
                    if (!SosDelivery.followable(r.snapshot, localAge)) { followDone += id; continue }
                    notifySosProgress(id, r.snapshot)
                }
                SosDelivery.Read.Absent -> followDone += id
                SosDelivery.Read.Error -> Unit             // réessayé au prochain passage
            }
        }
    }

    /**
     * Notification visible pour l'enfant quand ses parents ont VU son SOS, puis
     * quand ils ont répondu « Aide en route » — une fois par étape et par SOS, sauf
     * si l'écran l'a déjà montré au premier plan ([SosNotifier.alreadyShown]).
     * « Aide en route » est signalée au serveur seulement après un affichage réel
     * (écran au premier plan ou notification), et ce signal est réessayé tant que
     * le serveur ne l'a pas enregistré.
     */
    private suspend fun notifySosProgress(id: String, snapshot: SosDelivery.Snapshot) {
        val stage = SosDelivery.stage(snapshot)
        if (stage != SosDelivery.Stage.SEEN && stage != SosDelivery.Stage.HELP_COMING) return
        // Déjà confirmé au serveur lors d'un affichage réel (processus précédent) : rien à refaire.
        if (stage == SosDelivery.Stage.HELP_COMING && snapshot.ackShown) {
            SosNotifier.markShown(id, stage)
            return
        }
        if (!SosNotifier.alreadyShown(id, stage)) {
            if (!SosNotifier.show(appContext, stage)) return    // réessayé au prochain passage
            SosNotifier.markShown(id, stage)
        }
        if (stage == SosDelivery.Stage.HELP_COMING) runCatching { repo.sosAckShown(id) }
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
        val loc = client.currentFix(highAccuracy = s.highAccuracy) ?: return
        repo.insertFix(loc, source = "periodic", batteryLevel = batteryLevel())
    }

    /** Issue d'un check-in à la demande. */
    enum class CheckIn { SENT, NOT_SENT, SUPERVISION_NOT_VISIBLE }

    /** Check-in ponctuel (commande 'locate', D2). */
    suspend fun checkInOnDemand(): CheckIn {
        // Collecte demandée par le parent : jamais sans notification de supervision
        // visible (LOT 12b). L'appelant (CommandExecutor) laisse alors la commande
        // en attente si l'état est transitoire, sinon l'acquitte sans position.
        if (!SupervisionService.supervisionVisible(appContext)) return CheckIn.SUPERVISION_NOT_VISIBLE
        // On RECHARGE le réglage (il a pu changer) et on RESPECTE le choix du
        // parent : si le partage est désactivé (off / !enabled), on ne remonte
        // AUCUNE position — cohérent avec l'écran « mes données » qui dit alors
        // « partage désactivé ». Le SOS enfant (child-initiated) reste, lui,
        // toujours autorisé par un autre chemin.
        val s = refreshSettings()
        if (!s.enabled || s.mode == "off") return CheckIn.NOT_SENT
        val loc = client.currentFix(highAccuracy = s.highAccuracy) ?: return CheckIn.NOT_SENT
        val sent = repo.insertFix(loc, source = "on_demand", batteryLevel = batteryLevel())
        return if (sent) CheckIn.SENT else CheckIn.NOT_SENT
    }

    /** Batterie faible (D7) : remonte la dernière position + une alerte. Respecte
     *  le réglage de partage (pas de position si désactivé). */
    suspend fun onBatteryLow() {
        // Collecte automatique (position + alerte) : jamais sans supervision visible.
        if (!SupervisionService.supervisionVisible(appContext)) return
        val s = refreshSettings()
        if (!s.enabled || s.mode == "off") return
        val battery = batteryLevel()
        // Jamais une position mise en cache AVANT l'appairage (LOT 12b).
        val enrolledAt = store.enrolledAt
        val loc = client.lastKnown()?.takeIf { it.time >= enrolledAt }
            ?: client.currentFix(highAccuracy = false)
        if (loc != null) repo.insertFix(loc, source = "periodic", batteryLevel = battery)
        repo.insertSafetyAlert("low_battery", battery)
    }

    private fun batteryLevel(): Int? = runCatching {
        DeviceStatusCollector(appContext).collect().batteryLevel
    }.getOrNull()

    companion object {
        private const val SOS_POLL_MS = 15_000L     // vérif de l'état SOS
        private const val SOS_FIX_MS = 12_000L      // cadence de diffusion live pendant SOS
        // Lues aussi par l'écran « mes données » : le texte affiché à l'enfant suit
        // le comportement réel.
        const val MAX_SOS_LIVE_MS = 15 * 60_000L  // diffusion bornée à 15 min
        const val MIN_PERIODIC_INTERVAL_SEC = 300 // plancher du relevé périodique

        /** Intervalle réellement appliqué au relevé périodique, en minutes (arrondi). */
        fun periodicIntervalMinutes(intervalSec: Int): Int =
            (intervalSec.coerceAtLeast(MIN_PERIODIC_INTERVAL_SEC) + 30) / 60
    }
}
