package fr.controleparental.child.enforce

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import fr.controleparental.child.location.BootClock

/**
 * Cache CHIFFRÉ des règles d'accès (LOT 2) pour une application fiable même
 * hors ligne (les règles restent celles de la dernière synchro). Clé maître
 * dans l'Android Keystore (comme SupervisionStore).
 */
class PolicyCache(context: Context) {

    private val prefs: SharedPreferences = run {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "policy_cache_secure",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    /** Dernier jeu de règles sérialisé (JSON brut renvoyé par PolicyClient). */
    var rulesJson: String?
        get() = prefs.getString(KEY_RULES, null)
        set(v) { prefs.edit().putString(KEY_RULES, v).apply() }

    /**
     * Base de packages « connus/approuvés » pour la validation d'installation
     * (B2) : capturée à la première synchro. Une app absente de cette base et
     * sans règle `allow` est considérée nouvelle → en attente d'accord parent.
     */
    var approvedPackages: Set<String>
        get() = prefs.getStringSet(KEY_APPROVED, emptySet()) ?: emptySet()
        set(v) { prefs.edit().putStringSet(KEY_APPROVED, v).apply() }

    val hasBaseline: Boolean get() = prefs.contains(KEY_APPROVED)

    // --- Pause instantanée (commande parent) ---------------------------------
    //
    // CONTRAT lu par l'écran de pause (LOT 13a) et par le moteur de blocage :
    //   * [pauseActive] : vrai tant que la pause dure. Une pause AVEC DURÉE se
    //     termine d'elle-même, même hors ligne (PauseTimer) ;
    //   * [pauseInfo] : fin prévue (heure murale, null = jusqu'à reprise) et
    //     message du parent à afficher sur l'écran de pause (null = aucun).

    /** Ce que l'écran de pause peut afficher. */
    data class PauseInfo(val active: Boolean, val untilEpochMs: Long?, val message: String?)

    private val appContext: Context = context.applicationContext ?: context

    var ownerActivationHandled: Boolean
        get() = prefs.getBoolean("owner_activation_handled", false)
        set(value) { prefs.edit().putBoolean("owner_activation_handled", value).commit() }

    /** État absent avant la première observation du statut, conservé à zéro après expiration. */
    fun setupWindow(): SetupWindow? = if (!prefs.contains("setup_left")) null else SetupWindow(
        prefs.getLong("setup_left", 0), prefs.getLong("setup_elapsed", 0),
        prefs.getLong("setup_wall", 0), prefs.getInt("setup_boot", -1),
    )

    fun updateSetupWindow(): SetupWindow = synchronized(windowLock) {
        val elapsed = BootClock.elapsedMs()
        val wall = System.currentTimeMillis()
        val boot = BootClock.bootCount(appContext)
        val old = setupWindow()
        val next = old?.at(elapsed, wall, boot) ?: SetupWindow(SetupWindow.DURATION, elapsed, wall, boot)
        // Conserver un plafond durable, y compris si l'heure change avant un redémarrage.
        if (old == null || old.boot != boot || old.remaining > 0 && (
                next.remaining == 0L || elapsed - old.elapsed >= 30_000L ||
                    kotlin.math.abs((wall - old.wall) - (elapsed - old.elapsed)) > 1_000L
                )) {
            prefs.edit().putLong("setup_left", next.remaining).putLong("setup_elapsed", next.elapsed)
                .putLong("setup_wall", next.wall).putInt("setup_boot", next.boot).commit()
        }
        next
    }

    private fun pauseState() = PauseTimer.State(
        active = prefs.getBoolean(KEY_PAUSE, false),
        startedWallMs = prefs.getLong(KEY_PAUSE_STARTED, 0L),
        untilWallMs = prefs.getLong(KEY_PAUSE_UNTIL_WALL, 0L),
        untilElapsedMs = prefs.getLong(KEY_PAUSE_UNTIL_ELAPSED, 0L),
        boot = prefs.getInt(KEY_PAUSE_BOOT, -1),
        message = prefs.getString(KEY_PAUSE_MESSAGE, null),
    )

    private fun writePause(s: PauseTimer.State) {
        prefs.edit()
            .putBoolean(KEY_PAUSE, s.active)
            .putLong(KEY_PAUSE_STARTED, s.startedWallMs)
            .putLong(KEY_PAUSE_UNTIL_WALL, s.untilWallMs)
            .putLong(KEY_PAUSE_UNTIL_ELAPSED, s.untilElapsedMs)
            .putInt(KEY_PAUSE_BOOT, s.boot)
            .apply { if (s.message == null) remove(KEY_PAUSE_MESSAGE) else putString(KEY_PAUSE_MESSAGE, s.message) }
            .apply()
    }

    /**
     * Pause en cours ? Une pause dont la durée est écoulée vaut « terminée ».
     * LECTURE SANS EFFET DE BORD : le moteur la lit chaque seconde pendant que les
     * commandes s'exécutent dans une autre coroutine (LOT 13a) ; effacer ici une
     * pause expirée pourrait effacer une pause que « Pause » vient d'écrire. Seul
     * le traitement des commandes écrit (sous CommandExecutor.processLock) ; une
     * pause expirée restée en mémoire est simplement remplacée par la suivante.
     * L'écriture directe reste possible : `true` = jusqu'à reprise, `false` = reprise.
     */
    var pauseActive: Boolean
        get() {
            // Cas courant (aucune pause) : une seule lecture.
            if (!prefs.getBoolean(KEY_PAUSE, false)) return false
            return PauseTimer.isActive(pauseState(), System.currentTimeMillis(), BootClock.elapsedMs(), BootClock.bootCount(appContext))
        }
        set(v) { if (v) startPause(null, null) else clearPause() }

    /** Démarre (ou remplace) la pause. [durationMs] null = jusqu'à reprise. */
    fun startPause(durationMs: Long?, message: String?) {
        writePause(
            PauseTimer.start(
                durationMs, message, System.currentTimeMillis(), BootClock.elapsedMs(), BootClock.bootCount(appContext),
            ),
        )
    }

    /** Fin de la pause (reprise par le parent ou durée écoulée) ; le message part avec elle. */
    fun clearPause() { writePause(PauseTimer.State()) }

    /** Message du parent reçu PENDANT une pause : montré par l'écran de pause. Sans pause : ignoré. */
    fun setPauseMessage(message: String?) {
        if (!pauseActive) return   // pas de pause, ou pause expirée
        writePause(pauseState().copy(message = message?.trim()?.takeIf { it.isNotEmpty() }?.take(PauseTimer.MAX_MESSAGE)))
    }

    /** État de la pause pour l'écran de pause (LOT 13a). */
    fun pauseInfo(): PauseInfo {
        if (!pauseActive) return PauseInfo(false, null, null)
        val s = pauseState()
        val now = System.currentTimeMillis()
        val left = PauseTimer.remainingMs(s, now, BootClock.elapsedMs(), BootClock.bootCount(appContext))
        return PauseInfo(true, left?.let { now + it }, s.message)
    }

    /**
     * Commandes exécutées dont le compte rendu n'a pas encore pu partir (JSON,
     * CommandPolicy.ledger*) : jamais réexécutées à la relève suivante.
     */
    var commandLedger: String?
        get() = prefs.getString(KEY_LEDGER, null)
        set(v) { prefs.edit().apply { if (v == null) remove(KEY_LEDGER) else putString(KEY_LEDGER, v) }.commit() }

    /**
     * « Faire sonner » (LOT 13d) : volume d'alarme d'AVANT la sonnerie. Mémorisé
     * pour être rétabli même si le processus meurt pendant la sonnerie
     * (RingController.restoreAfterRestart au démarrage du service). null = rien.
     */
    var ringSavedAlarmVolume: Int?
        get() = prefs.getInt(KEY_RING_VOLUME, -1).takeIf { it >= 0 }
        set(v) { prefs.edit().apply { if (v == null || v < 0) remove(KEY_RING_VOLUME) else putInt(KEY_RING_VOLUME, v) }.commit() }

    /**
     * Retrait de l'administrateur de l'appareil PAS ENCORE reçu par le serveur
     * (LOT 13d, S4) : renvoyé par la surveillance tant que l'administrateur n'est
     * pas réactivé (AdminRemovalPolicy).
     */
    var adminRemovalUnreported: Boolean
        get() = prefs.getBoolean(KEY_ADMIN_REMOVAL, false)
        set(v) { prefs.edit().apply { if (v) putBoolean(KEY_ADMIN_REMOVAL, true) else remove(KEY_ADMIN_REMOVAL) }.commit() }

    /** Délai de grâce (V6) : prolongations prises aujourd'hui ([GraceState.serialize]). */
    var graceState: String?
        get() = prefs.getString(KEY_GRACE, null)
        set(v) { prefs.edit().putString(KEY_GRACE, v).apply() }

    /** Temps du jour des AUTRES appareils de l'enfant ([SharedUsage.serialize]). */
    var sharedUsage: String?
        get() = prefs.getString(KEY_SHARED_USAGE, null)
        set(v) { prefs.edit().putString(KEY_SHARED_USAGE, v).apply() }

    /** Demandes récentes de l'enfant et leur statut ([RequestLedger.serialize]). */
    var requestLedger: String?
        get() = prefs.getString(KEY_REQUESTS, null)
        set(v) { prefs.edit().putString(KEY_REQUESTS, v).apply() }

    /**
     * Périodes du jour où l'écran de pause recouvrait une appli
     * ([BlockedIntervals.serialize]) : ce temps ne compte pas dans les limites,
     * même après un redémarrage du service.
     */
    var blockedIntervals: String?
        get() = prefs.getString(KEY_BLOCKED, null)
        set(v) { prefs.edit().putString(KEY_BLOCKED, v).apply() }

    /**
     * Android 8 à 9 : dernier « signe de vie » (heure murale, toutes les 30 s écran
     * allumé), pour clore au bon moment la session ouverte avant un redémarrage.
     */
    var lastSignOfLife: Long
        get() = prefs.getLong(KEY_SIGN_OF_LIFE, 0L)
        set(v) { prefs.edit().putLong(KEY_SIGN_OF_LIFE, v).apply() }

    /** Désenrôlement (LOT 12b) : rien de l'ancien enfant ne doit subsister. */
    fun clear() { prefs.edit().clear().commit() }

    private companion object {
        private val windowLock = Any()
        const val KEY_RULES = "rules_json"
        const val KEY_SHARED_USAGE = "shared_usage"
        const val KEY_APPROVED = "approved_packages"
        const val KEY_PAUSE = "pause_active"
        const val KEY_PAUSE_STARTED = "pause_started_wall"
        const val KEY_PAUSE_UNTIL_WALL = "pause_until_wall"
        const val KEY_PAUSE_UNTIL_ELAPSED = "pause_until_elapsed"
        const val KEY_PAUSE_BOOT = "pause_boot"
        const val KEY_PAUSE_MESSAGE = "pause_message"
        const val KEY_LEDGER = "command_ledger"
        const val KEY_RING_VOLUME = "ring_saved_alarm_volume"
        const val KEY_ADMIN_REMOVAL = "admin_removal_unreported"
        const val KEY_GRACE = "grace_state"
        const val KEY_REQUESTS = "request_ledger"
        const val KEY_BLOCKED = "blocked_intervals"
        const val KEY_SIGN_OF_LIFE = "last_sign_of_life"
    }
}
