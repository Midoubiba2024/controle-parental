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
        val now = System.currentTimeMillis()
        handleSos(now)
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
        if (current == null && previous == null) { sosId = null; return }
        // État de CES SOS (clos ? jamais créé ?), à cadence modérée. Erreur réseau :
        // on garde le choix courant ; ligne courante absente : relais du précédent (V2).
        if (now - lastSosPollMs >= SOS_POLL_MS) {
            lastSosPollMs = now
            val cs = current?.let { runCatching { repo.sosState(it.id) }.getOrDefault(SosChoice.RowState.ERROR) }
                ?: SosChoice.RowState.ABSENT
            val ps = if (cs == SosChoice.RowState.ABSENT && previous != null) {
                runCatching { repo.sosState(previous.id) }.getOrDefault(SosChoice.RowState.ERROR)
            } else null
            sosId = SosChoice.next(current?.id, cs, previous?.id, ps, kept = sosId)
        }
        val active = sosId ?: return
        // Toujours un SOS LOCAL encore dans sa fenêtre.
        if (active != current?.id && active != previous?.id) return
        if (now - lastSosFixMs < SOS_FIX_MS) return
        lastSosFixMs = now
        // Temps consommé mémorisé à chaque relevé : sert à la reprise après redémarrage.
        current?.let { c ->
            if (c.id == active) store.localSos = c.copy(consumedMs = (nowElapsed - c.startedElapsedMs).coerceAtLeast(0L))
        }
        val loc = client.currentFix(highAccuracy = true) ?: return
        repo.insertFix(loc, source = "sos", batteryLevel = batteryLevel())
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
        if (!client.hasAnyLocationPermission()) return CheckInResult.NO_PERMISSION
        val loc = client.currentFix(highAccuracy = s.highAccuracy) ?: return CheckInResult.NO_FIX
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
