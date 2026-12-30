package fr.controleparental.child.data

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import fr.controleparental.child.pairing.AuthSession
import fr.controleparental.child.pairing.PairingProtocol
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.service.Unenrollment
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Stockage CHIFFRÉ de l'état d'enrôlement et de la session enfant.
 * (EncryptedSharedPreferences — clé maître dans l'Android Keystore.)
 */
class SupervisionStore(context: Context) {

    private val appContext: Context = context.applicationContext ?: context

    private val prefs: SharedPreferences = run {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "supervision_secure",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    data class Enrollment(
        val deviceId: String,
        val familyId: String,
        val childId: String,
        val mode: String,
        val accessToken: String,
        val refreshToken: String,
        /** Expiration de [accessToken], secondes epoch de l'horloge LOCALE (0 = inconnue). */
        val expiresAt: Long = 0L,
        /** Réception de [accessToken], même horloge (0 = inconnue). */
        val obtainedAt: Long = 0L,
    )

    init {
        // État observable initialisé UNE fois par processus depuis le stockage.
        if (!stateLoaded) synchronized(Companion) {
            if (!stateLoaded) {
                _current.value = readIds()
                _unenrolled.value = prefs.getString(KEY_UNENROLL_REASON, null)
                    ?.let { runCatching { UnenrollReason.valueOf(it) }.getOrNull() }
                _callConsents.value = callConsent
                stateLoaded = true
            }
        }
    }

    val isEnrolled: Boolean get() = prefs.contains(KEY_DEVICE_ID)

    private fun readIds(): Ids? {
        val device = prefs.getString(KEY_DEVICE_ID, null) ?: return null
        return Ids(device, prefs.getString(KEY_CHILD_ID, "")!!)
    }

    /**
     * Appairage réussi (LOT 12) : la session anonyme EN ATTENTE devient la session
     * de l'appareil, et le blocage anti force brute est levé. Écriture synchrone
     * (`commit`) : jamais d'enrôlement à moitié écrit, ni de session en attente
     * réutilisée après succès.
     */
    fun completeEnrollment(e: Enrollment) {
        val now = System.currentTimeMillis()
        prefs.edit()
            .putString(KEY_DEVICE_ID, e.deviceId)
            .putString(KEY_FAMILY_ID, e.familyId)
            .putString(KEY_CHILD_ID, e.childId)
            .putString(KEY_MODE, e.mode)
            .putString(KEY_ACCESS, e.accessToken)
            .putString(KEY_REFRESH, e.refreshToken)
            .putLong(KEY_EXPIRES_AT, e.expiresAt)
            .putLong(KEY_OBTAINED_AT, e.obtainedAt)
            // Minimisation (LOT 12b) : toute collecte commence à l'appairage.
            .putLong(KEY_ENROLLED_AT, now)
            // LOT 21 (S19.1) — ancrage de l'heure pour le re-datage de l'usage par Android.
            .putLong(KEY_CLOCK_ANCHOR_WALL, now)
            .putLong(KEY_CLOCK_ANCHOR_ELAPSED, BootClock.elapsedMs())
            .putInt(KEY_CLOCK_ANCHOR_BOOT, BootClock.bootCount(appContext))
            .putString(KEY_CLOCK_ANCHOR_PROCESS, PROCESS_TOKEN)
            .remove(KEY_CLOCK_CHANGES)
            .remove(KEY_CLOCK_CLOSED)
            .remove(KEY_CLOCK_WORST_FLOOR)
            .remove(KEY_CLOCK_SEQ)
            .remove(KEY_CLOCK_WORST_SEQ)
            .remove(KEY_CLOCK_LEGACY_SEQ)
            .remove(KEY_CLOCK_BLOCK_MIN)
            .remove(KEY_CLOCK_BLOCK_MAX)
            .remove(KEY_CLOCK_LEGACY_SHIFT)
            .putInt(KEY_INVISIBLE_FROM_SEQ, 0)
            .putInt(KEY_LAST_VISIBLE_SEQ, 0)
            .putInt(KEY_PURGED_FROM_SEQ, 0)
            .remove(KEY_PURGED_LAST_TO)
            .putInt(KEY_PURGED_TO_SEQ, 0)
            // Rien d'un appairage précédent (écriture tardive d'un client en vol).
            .remove(KEY_CALLS)
            .remove(KEY_LOC_SETTINGS)
            .remove(KEY_FILTER_DESIRED)
            .remove(KEY_STATUS_TS)
            .remove(KEY_MSG_WM)
            .remove(KEY_LAST_VISIBLE_AT)
            // La période [appairage, premier constat visible) est une coupure (V3).
            .putLong(KEY_INVISIBLE_FROM, now)
            .remove(KEY_VIS_TOKEN)
            .remove(KEY_VIS_BOOT)
            .remove(KEY_VIS_CHECK_AT)
            .remove(KEY_VIS_CHECK_ELAPSED)
            .remove(KEY_INVISIBLE_GAPS)
            .remove(KEY_PURGED_THROUGH)
            .remove(KEY_INVISIBLE_HIGH)
            .remove(KEY_CLOCK_SHIFT)
            .remove(KEY_SUPERVISION_STOP)
            .remove(KEY_SUPERVISION_REPORTED)
            .remove(KEY_SUPERVISION_REPORTED_AT)
            .remove(KEY_SOS_PREV_ID)
            .remove(KEY_SOS_PREV_BOOT)
            .remove(KEY_SOS_PREV_ELAPSED)
            .remove(KEY_SOS_PREV_WALL)
            .remove(KEY_SOS_PREV_CONSUMED)
            .remove(KEY_SOS_LOCAL_ID)
            .remove(KEY_SOS_LOCAL_BOOT)
            .remove(KEY_SOS_LOCAL_ELAPSED)
            .remove(KEY_SOS_LOCAL_WALL)
            .remove(KEY_SOS_LOCAL_CONSUMED)
            .remove(KEY_PENDING_ACCESS)
            .remove(KEY_PENDING_REFRESH)
            .remove(KEY_PENDING_EXPIRES_AT)
            .remove(KEY_PENDING_USER_ID)
            .remove(KEY_PENDING_OBTAINED_AT)
            .remove(KEY_PAIRING_BLOCKED_UNTIL)
            .remove(KEY_UNENROLL_REASON)
            .remove(KEY_UNENROLL_MAJORITY)
            // Un nouvel appairage annule définitivement les reprises de l'ancien démontage.
            .remove(KEY_TEARDOWN_REASON)
            .remove(KEY_TEARDOWN_PENDING)
            .commit()
        _unenrolled.value = null
        _callConsents.value = null
        _current.value = Ids(e.deviceId, e.childId)
    }

    /**
     * Met à jour les jetons de la session de l'appareil (après un refresh GoTrue).
     * Les refresh tokens sont À USAGE UNIQUE (rotation) : `commit()` pour que le
     * nouveau soit écrit AVANT tout usage de l'access token (docs/14-APPAIRAGE.md §4).
     */
    fun updateTokens(s: AuthSession) {
        prefs.edit()
            .putString(KEY_ACCESS, s.accessToken)
            .putString(KEY_REFRESH, s.refreshToken)
            .putLong(KEY_EXPIRES_AT, s.expiresAt)
            .putLong(KEY_OBTAINED_AT, s.obtainedAt)
            .commit()
    }

    /**
     * Session ANONYME en attente d'appairage (§5) : créée au premier appui sur
     * « Associer », RÉUTILISÉE pour les essais suivants (mêmes limites côté
     * serveur), jetée si le serveur la refuse ou après succès.
     */
    fun loadPendingSession(): AuthSession? {
        val access = prefs.getString(KEY_PENDING_ACCESS, null) ?: return null
        val refresh = prefs.getString(KEY_PENDING_REFRESH, null) ?: return null
        val userId = prefs.getString(KEY_PENDING_USER_ID, null) ?: return null
        return AuthSession(
            access, refresh, prefs.getLong(KEY_PENDING_EXPIRES_AT, 0L), userId,
            obtainedAt = prefs.getLong(KEY_PENDING_OBTAINED_AT, 0L),
        )
    }

    fun savePendingSession(s: AuthSession) {
        prefs.edit()
            .putString(KEY_PENDING_ACCESS, s.accessToken)
            .putString(KEY_PENDING_REFRESH, s.refreshToken)
            .putLong(KEY_PENDING_EXPIRES_AT, s.expiresAt)
            .putString(KEY_PENDING_USER_ID, s.userId)
            .putLong(KEY_PENDING_OBTAINED_AT, s.obtainedAt)
            .commit()
    }

    fun clearPendingSession() {
        prefs.edit()
            .remove(KEY_PENDING_ACCESS)
            .remove(KEY_PENDING_REFRESH)
            .remove(KEY_PENDING_EXPIRES_AT)
            .remove(KEY_PENDING_USER_ID)
            .remove(KEY_PENDING_OBTAINED_AT)
            .commit()
    }

    /**
     * Fin du blocage `too_many_attempts` (epoch ms, 0 = aucun). Persisté : fermer
     * et rouvrir l'appli ne contourne pas l'attente demandée par le serveur.
     * Jamais plus de 15 min dans le futur (PairingProtocol.effectiveBlockedUntil).
     */
    var pairingBlockedUntil: Long
        // Borné à 15 min à la lecture (heure murale, horloge reculée) ; la valeur
        // bornée est RÉÉCRITE pour que le blocage finisse réellement.
        get() {
            val clamp = PairingProtocol.clampBlockedUntil(
                prefs.getLong(KEY_PAIRING_BLOCKED_UNTIL, 0L), System.currentTimeMillis(),
            )
            clamp.toPersist?.let { prefs.edit().putLong(KEY_PAIRING_BLOCKED_UNTIL, it).apply() }
            return clamp.effective
        }
        set(value) { prefs.edit().putLong(KEY_PAIRING_BLOCKED_UNTIL, value).apply() }

    /**
     * Désenrôlement subi (§4 session perdue, §5 appareil retiré par le parent) :
     * efface l'enrôlement ET la session locale (tout le stockage de supervision)
     * en écrivant, dans le MÊME commit, le motif et un drapeau « démontage en
     * attente ». Puis lance le démontage centralisé ([Unenrollment]) : levée de
     * toutes les restrictions, notification visible, arrêt du service — quel que
     * soit l'appelant (worker, VPN, boucle, écran). Plus aucune requête ne part
     * ensuite : tous les clients s'arrêtent sur « non enrôlé ».
     *
     * Le motif est écrit DEUX fois : pour l'écran d'appairage (effacé quand l'enfant
     * a lu le message) et pour le démontage ([teardownReason], effacé seulement à la
     * fin du démontage) — la reprise d'un démontage interrompu sait ainsi s'il faut
     * rendre le statut de propriétaire de l'appareil ([UnenrollReason.DEVICE_REMOVED]).
     */
    fun unenroll(reason: UnenrollReason, majority: Boolean = false) {
        val previous = load()
        prefs.edit().clear()
            .putString(KEY_UNENROLL_REASON, reason.name)
            // LOT 21 — fin à 18 ans : seulement le message de l'écran d'appairage.
            .putBoolean(KEY_UNENROLL_MAJORITY, majority)
            .putString(KEY_TEARDOWN_REASON, reason.name)
            .putBoolean(KEY_TEARDOWN_PENDING, true)
            .commit()
        _current.value = null
        _callConsents.value = null
        _unenrolled.value = reason
        Unenrollment.releaseAsync(appContext, reason, previous)
    }

    /** Message de désenrôlement affiché : consommé par l'écran d'appairage. */
    fun acknowledgeUnenrolled() {
        prefs.edit().remove(KEY_UNENROLL_REASON).remove(KEY_UNENROLL_MAJORITY).apply()
        _unenrolled.value = null
    }

    /**
     * LOT 21 — le dernier désenrôlement est la fin de la supervision à 18 ans
     * (`device_supervision_state` → `cause` = `majority`) : l'écran d'appairage dit
     * « Tu as 18 ans : la supervision est terminée » au lieu de « demande un nouveau code »
     * (tout nouvel appairage serait refusé). N'influence JAMAIS le démontage lui-même.
     */
    val unenrolledForMajority: Boolean get() = prefs.getBoolean(KEY_UNENROLL_MAJORITY, false)

    /**
     * Un démontage ([Unenrollment]) a été demandé et n'est pas encore terminé
     * (processus tué pendant le démontage) : rejoué au démarrage et au boot.
     */
    var teardownPending: Boolean
        get() = prefs.getBoolean(KEY_TEARDOWN_PENDING, false)
        set(value) { prefs.edit().putBoolean(KEY_TEARDOWN_PENDING, value).commit() }

    /**
     * Motif du démontage en attente, persisté avec lui (null = aucun, ou démontage
     * d'avant le LOT 13d). Non effacé par [acknowledgeUnenrolled].
     */
    val teardownReason: UnenrollReason?
        get() = prefs.getString(KEY_TEARDOWN_REASON, null)
            ?.let { runCatching { UnenrollReason.valueOf(it) }.getOrNull() }

    /** Démontage terminé : drapeau et motif effacés ensemble. */
    fun finishTeardown() {
        prefs.edit().putBoolean(KEY_TEARDOWN_PENDING, false).remove(KEY_TEARDOWN_REASON).commit()
    }

    fun load(): Enrollment? {
        if (!isEnrolled) return null
        return Enrollment(
            deviceId = prefs.getString(KEY_DEVICE_ID, "")!!,
            familyId = prefs.getString(KEY_FAMILY_ID, "")!!,
            childId = prefs.getString(KEY_CHILD_ID, "")!!,
            mode = prefs.getString(KEY_MODE, "standard")!!,
            accessToken = prefs.getString(KEY_ACCESS, "")!!,
            refreshToken = prefs.getString(KEY_REFRESH, "")!!,
            expiresAt = prefs.getLong(KEY_EXPIRES_AT, 0L),
            obtainedAt = prefs.getLong(KEY_OBTAINED_AT, 0L),
        )
    }

    /**
     * Instant de l'appairage (epoch ms) : borne basse de TOUTE collecte
     * (CollectionWindows). 0 = enrôlement antérieur au LOT 12b (pas de borne).
     */
    val enrolledAt: Long get() = prefs.getLong(KEY_ENROLLED_AT, 0L)
    // Valeur BRUTE, jamais réécrite (tour 5, U2) : une horloge temporairement en
    // retard exclut tout (échec fermé) au lieu de faire reculer définitivement la borne.

    private fun visibilityState() = VisibilityGaps.State(
        lastVisibleAt = prefs.getLong(KEY_LAST_VISIBLE_AT, 0L),
        invisibleFrom = prefs.getLong(KEY_INVISIBLE_FROM, 0L),
        processToken = prefs.getString(KEY_VIS_TOKEN, null),
        boot = prefs.getInt(KEY_VIS_BOOT, -1),
        gaps = VisibilityGaps.gapsFromJson(prefs.getString(KEY_INVISIBLE_GAPS, null)),
        purgedThrough = prefs.getLong(KEY_PURGED_THROUGH, 0L),
        invisibleHigh = prefs.getLong(KEY_INVISIBLE_HIGH, 0L),
        lastCheckAt = prefs.getLong(KEY_VIS_CHECK_AT, 0L),
        lastCheckElapsed = prefs.getLong(KEY_VIS_CHECK_ELAPSED, 0L),
        clockShift = prefs.getLong(KEY_CLOCK_SHIFT, 0L),
        // Absents (état d'avant le LOT 21) : repère de l'amorce (ClockRebase.legacy).
        invisibleFromSeq = prefs.getInt(KEY_INVISIBLE_FROM_SEQ, VisibilityGaps.LEGACY_SEQ),
        lastVisibleSeq = prefs.getInt(KEY_LAST_VISIBLE_SEQ, VisibilityGaps.LEGACY_SEQ),
        purgedLastTo = prefs.getLong(KEY_PURGED_LAST_TO, 0L),
        purgedFromSeq = prefs.getInt(KEY_PURGED_FROM_SEQ, VisibilityGaps.LEGACY_SEQ),
        purgedToSeq = prefs.getInt(KEY_PURGED_TO_SEQ, VisibilityGaps.LEGACY_SEQ),
    )

    /**
     * Constat de visibilité de la supervision (boucle du service, MetricsWorker) :
     * enregistre les coupures OBSERVÉES (VisibilityGaps) — jamais déduites d'un
     * écart d'heure murale (veille du processeur ≠ coupure). [nowElapsed] (temps
     * écoulé depuis le démarrage, lu avec [now]) mesure un changement d'heure
     * pendant une coupure non observée (processus tué, LOT 13d S10).
     */
    fun observeSupervision(
        visible: Boolean,
        now: Long = System.currentTimeMillis(),
        nowElapsed: Long = BootClock.elapsedMs(),
    ) {
        if (!isEnrolled) return
        // LOT 21 (S19.1) — heure changée depuis le dernier constat : notée avant tout ; puis
        // constat de visibilité sous le verrou commun (jamais deux constats mêlés).
        runCatching { rebaseClock(now, nowElapsed) }
        synchronized(OBSERVE_LOCK) { observeVisibilityLocked(visible, now, nowElapsed) }
    }

    private fun observeVisibilityLocked(visible: Boolean, now: Long, nowElapsed: Long) {
        if (!isEnrolled) return
        val step = VisibilityGaps.observe(
            visibilityState(), visible, now, nowElapsed, PROCESS_TOKEN, BootClock.bootCount(appContext),
            seq = clockState().seq,
        )
        if (!step.persist) return
        val st = step.state
        // AVANT l'écriture : un envoi d'appels en cours voit toujours la coupure ou l'oubli.
        if (step.forgottenUntil > 0L) CallStart.shared.onGapForgotten(step.forgottenUntil)
        prefs.edit()
            .putLong(KEY_LAST_VISIBLE_AT, st.lastVisibleAt)
            .putLong(KEY_INVISIBLE_FROM, st.invisibleFrom)
            .putString(KEY_VIS_TOKEN, st.processToken)
            .putInt(KEY_VIS_BOOT, st.boot)
            .putString(KEY_INVISIBLE_GAPS, VisibilityGaps.gapsToJson(st.gaps))
            .putLong(KEY_PURGED_THROUGH, st.purgedThrough)
            .putLong(KEY_INVISIBLE_HIGH, st.invisibleHigh)
            .putLong(KEY_VIS_CHECK_AT, st.lastCheckAt)
            .putLong(KEY_VIS_CHECK_ELAPSED, st.lastCheckElapsed)
            .putLong(KEY_CLOCK_SHIFT, st.clockShift)
            .putInt(KEY_INVISIBLE_FROM_SEQ, st.invisibleFromSeq)
            .putInt(KEY_LAST_VISIBLE_SEQ, st.lastVisibleSeq)
            .putLong(KEY_PURGED_LAST_TO, st.purgedLastTo)
            .putInt(KEY_PURGED_FROM_SEQ, st.purgedFromSeq)
            .putInt(KEY_PURGED_TO_SEQ, st.purgedToSeq)
            .apply()
    }

    // --- LOT 21 (défaut S19.1) — usage re-daté par Android quand l'heure change -------

    private fun clockState(): ClockRebase.State {
        // Appairé avant le LOT 21 : aucun ancrage. Amorce par le décalage du LOT 17 (constat 1
        // de la relecture) : le plancher ne retombe jamais sous celui de main.
        if (isEnrolled && !prefs.contains(KEY_CLOCK_ANCHOR_WALL)) {
            return ClockRebase.legacy(prefs.getLong(KEY_CLOCK_SHIFT, 0L))
        }
        return ClockRebase.State(
            anchorWall = prefs.getLong(KEY_CLOCK_ANCHOR_WALL, 0L),
            anchorElapsed = prefs.getLong(KEY_CLOCK_ANCHOR_ELAPSED, 0L),
            anchorBoot = prefs.getInt(KEY_CLOCK_ANCHOR_BOOT, -1),
            anchorProcess = prefs.getString(KEY_CLOCK_ANCHOR_PROCESS, null),
            changes = ClockRebase.changesFromJson(prefs.getString(KEY_CLOCK_CHANGES, null)),
            changeWalls = ClockRebase.changesFromJson(prefs.getString(KEY_CLOCK_CHANGE_WALLS, null)),
            closed = prefs.getBoolean(KEY_CLOCK_CLOSED, false),
            worstFloor = prefs.getLong(KEY_CLOCK_WORST_FLOOR, 0L),
            seq = prefs.getInt(KEY_CLOCK_SEQ, ClockRebase.changesFromJson(prefs.getString(KEY_CLOCK_CHANGES, null)).size),
            worstSeq = prefs.getInt(KEY_CLOCK_WORST_SEQ, 0),
            legacySeq = prefs.getInt(KEY_CLOCK_LEGACY_SEQ, 0),
            blockMin = prefs.getLong(KEY_CLOCK_BLOCK_MIN, 0L),
            blockMax = prefs.getLong(KEY_CLOCK_BLOCK_MAX, 0L),
            legacyShift = prefs.getLong(KEY_CLOCK_LEGACY_SHIFT, 0L),
        )
    }

    private fun saveClock(st: ClockRebase.State) {
        prefs.edit()
            .putLong(KEY_CLOCK_ANCHOR_WALL, st.anchorWall)
            .putLong(KEY_CLOCK_ANCHOR_ELAPSED, st.anchorElapsed)
            .putInt(KEY_CLOCK_ANCHOR_BOOT, st.anchorBoot)
            .putString(KEY_CLOCK_ANCHOR_PROCESS, st.anchorProcess)
            .putString(KEY_CLOCK_CHANGES, ClockRebase.changesToJson(st.changes))
            .putString(KEY_CLOCK_CHANGE_WALLS, ClockRebase.changesToJson(st.changeWalls))
            .putBoolean(KEY_CLOCK_CLOSED, st.closed)
            .putLong(KEY_CLOCK_WORST_FLOOR, st.worstFloor)
            .putInt(KEY_CLOCK_SEQ, st.seq)
            .putInt(KEY_CLOCK_WORST_SEQ, st.worstSeq)
            .putInt(KEY_CLOCK_LEGACY_SEQ, st.legacySeq)
            .putLong(KEY_CLOCK_BLOCK_MIN, st.blockMin)
            .putLong(KEY_CLOCK_BLOCK_MAX, st.blockMax)
            .putLong(KEY_CLOCK_LEGACY_SHIFT, st.legacyShift)
            .commit()
    }

    /**
     * Mesure un changement d'heure depuis l'ancrage et l'enregistre (ClockRebase). Appelé à
     * chaque constat de supervision, sur ACTION_TIME_CHANGED (ClockChangeReceiver) et juste
     * avant de lire l'usage. Sous le verrou commun des constats (boucle, tâche de fond, écran).
     */
    fun rebaseClock(now: Long = System.currentTimeMillis(), nowElapsed: Long = BootClock.elapsedMs()): ClockRebase.State =
        synchronized(OBSERVE_LOCK) {
            val current = clockState()
            if (!isEnrolled) return@synchronized current
            val step = ClockRebase.observe(current, now, nowElapsed, BootClock.bootCount(appContext), PROCESS_TOKEN)
            if (step.changed) {
                saveClock(step.state)
                // Trace sans contenu (vérifiée par le téléphone virtuel, S19.1) : nouvel ancrage
                // après un démarrage, clos proprement ou non (on suppose alors le pire).
                if (step.state.seq != current.seq) {
                    val sec = (step.state.changes.lastOrNull() ?: 0L) / 1000
                    runCatching { Log.i(CLOCK_TAG, "changement d'heure mesuré : ${if (sec >= 0) "+" else ""}$sec s (n° ${step.state.seq}, décalage net ${step.state.shift / 1000} s)") }
                } else if (current.anchorWall <= 0L) {
                    runCatching { Log.i(CLOCK_TAG, "ancrage initial (appareil appairé avant le LOT 21 : amorce ${current.shift / 1000} s)") }
                }
                if (current.anchorWall > 0L && step.state.anchorWall == now && step.state.seq == current.seq) {
                    val pire = step.state.worstFloor != current.worstFloor
                    runCatching { Log.i(CLOCK_TAG, if (pire) "nouvel ancrage : démarrage précédent non clos, on suppose le pire" else "nouvel ancrage : démarrage précédent clos proprement") }
                }
            }
            step.state
        }

    /** Extinction du téléphone (ACTION_SHUTDOWN) : dernier constat, démarrage clos proprement. */
    fun closeClock() = synchronized(OBSERVE_LOCK) {
        if (!isEnrolled) return@synchronized
        saveClock(
            ClockRebase.close(
                clockState(), System.currentTimeMillis(), BootClock.elapsedMs(), BootClock.bootCount(appContext), PROCESS_TOKEN,
            ),
        )
        runCatching { Log.i(CLOCK_TAG, "extinction : démarrage clos proprement") }
        Unit
    }

    /** Décalage net de l'heure depuis l'appairage, à signaler au parent (minutes) ; null s'il est faible. */
    fun clockShiftMinutes(): Int? = ClockRebase.reportMinutes(clockState())

    /** Borne basse de l'USAGE, dans le repère re-daté par Android (ClockRebase, source unique). */
    fun usageFloor(clock: ClockRebase.State = rebaseClock()): Long =
        ClockRebase.usageFloor(enrolledAt, visibilityState(), clock)

    /** Coupures à exclure de l'USAGE, décalées des seuls changements d'heure postérieurs à leur prise. */
    fun usageExcludedGaps(clock: ClockRebase.State = rebaseClock(), now: Long = System.currentTimeMillis()): List<VisibilityGaps.Gap> =
        ClockRebase.usageGaps(visibilityState(), clock, now)

    /** Borne basse de l'inventaire : appairage et coupures purgées (heure brute, relecture N3). */
    fun inventoryFloor(): Long = CollectionWindows.inventoryFloor(enrolledAt, visibilityState().purgedThrough)

    /** Borne basse de TOUTE collecte (usage compris) : appairage ET coupures purgées (LOT 13d). */
    fun collectionFloor(): Long = VisibilityGaps.collectionFloor(enrolledAt, visibilityState())

    /**
     * LOT 13d — pourquoi le service de supervision ne tourne pas (FgsPolicy.State.wire),
     * null = il tourne (ou n'a jamais été arrêté). Écrit par le service et sa
     * surveillance ; lu pour la notification « supervision arrêtée » et le
     * signalement au parent.
     */
    var supervisionStopState: String?
        get() = prefs.getString(KEY_SUPERVISION_STOP, null)
        set(v) {
            if (v == prefs.getString(KEY_SUPERVISION_STOP, null)) return
            prefs.edit().apply { if (v == null) remove(KEY_SUPERVISION_STOP) else putString(KEY_SUPERVISION_STOP, v) }.commit()
        }

    /** Dernier état de supervision signalé au parent, et quand (rappels espacés). */
    val supervisionReportedState: String? get() = prefs.getString(KEY_SUPERVISION_REPORTED, null)
    val supervisionReportedAt: Long get() = prefs.getLong(KEY_SUPERVISION_REPORTED_AT, 0L)

    fun markSupervisionReported(state: String, at: Long = System.currentTimeMillis()) {
        prefs.edit().putString(KEY_SUPERVISION_REPORTED, state).putLong(KEY_SUPERVISION_REPORTED_AT, at).apply()
    }

    /** Intervalles à EXCLURE de la collecte (coupures closes + coupure en cours). */
    fun excludedGaps(now: Long = System.currentTimeMillis()): List<VisibilityGaps.Gap> =
        VisibilityGaps.excluded(visibilityState(), now)

    /**
     * SOS déclenché SUR CET APPAREIL (T1) : seul lui peut être diffusé en direct.
     * [startedWallMs] et [consumedMs] (LOT 13d) servent à REPRENDRE la diffusion
     * après un redémarrage, pour le temps restant seulement (SosWindow.resumeAfterReboot).
     */
    data class LocalSos(
        val id: String,
        val boot: Int,
        val startedElapsedMs: Long,
        /** Heure murale du déclenchement (0 = SOS d'avant le LOT 13d : pas de reprise). */
        val startedWallMs: Long = 0L,
        /** Temps de la fenêtre déjà consommé, mis à jour pendant la diffusion. */
        val consumedMs: Long = 0L,
    )

    /** SOS local PRÉCÉDENT : relais si un nouveau SOS n'a jamais été créé côté serveur (V2). */
    var localSosPrevious: LocalSos?
        get() {
            val id = prefs.getString(KEY_SOS_PREV_ID, null) ?: return null
            return LocalSos(
                id, prefs.getInt(KEY_SOS_PREV_BOOT, -1), prefs.getLong(KEY_SOS_PREV_ELAPSED, 0L),
                prefs.getLong(KEY_SOS_PREV_WALL, 0L), prefs.getLong(KEY_SOS_PREV_CONSUMED, 0L),
            )
        }
        set(v) {
            val e = prefs.edit()
            if (v == null) {
                e.remove(KEY_SOS_PREV_ID).remove(KEY_SOS_PREV_BOOT).remove(KEY_SOS_PREV_ELAPSED)
                    .remove(KEY_SOS_PREV_WALL).remove(KEY_SOS_PREV_CONSUMED)
            } else {
                e.putString(KEY_SOS_PREV_ID, v.id).putInt(KEY_SOS_PREV_BOOT, v.boot)
                    .putLong(KEY_SOS_PREV_ELAPSED, v.startedElapsedMs)
                    .putLong(KEY_SOS_PREV_WALL, v.startedWallMs).putLong(KEY_SOS_PREV_CONSUMED, v.consumedMs)
            }
            e.commit()
        }

    var localSos: LocalSos?
        get() {
            val id = prefs.getString(KEY_SOS_LOCAL_ID, null) ?: return null
            return LocalSos(
                id, prefs.getInt(KEY_SOS_LOCAL_BOOT, -1), prefs.getLong(KEY_SOS_LOCAL_ELAPSED, 0L),
                prefs.getLong(KEY_SOS_LOCAL_WALL, 0L), prefs.getLong(KEY_SOS_LOCAL_CONSUMED, 0L),
            )
        }
        set(v) {
            val e = prefs.edit()
            if (v == null) {
                e.remove(KEY_SOS_LOCAL_ID).remove(KEY_SOS_LOCAL_BOOT).remove(KEY_SOS_LOCAL_ELAPSED)
                    .remove(KEY_SOS_LOCAL_WALL).remove(KEY_SOS_LOCAL_CONSUMED)
            } else {
                e.putString(KEY_SOS_LOCAL_ID, v.id).putInt(KEY_SOS_LOCAL_BOOT, v.boot)
                    .putLong(KEY_SOS_LOCAL_ELAPSED, v.startedElapsedMs)
                    .putLong(KEY_SOS_LOCAL_WALL, v.startedWallMs).putLong(KEY_SOS_LOCAL_CONSUMED, v.consumedMs)
            }
            e.commit()
        }

    /** LOT 38 — Accord de l'enfant sur ses appels ; null = rien encore pour l'appairage en cours. */
    val callConsent: CallConsent?
        get() = CallConsent.fromJson(prefs.getString(KEY_CALLS, null))?.takeIf { it.device == prefs.getString(KEY_DEVICE_ID, null) }

    /** Accord en cours : sans lui, le journal d'appels n'est pas lu. */
    val callSharing: CallSharing? get() = callConsent?.sharing

    /** Change l'accord en UNE écriture. null = l'appairage [device] n'est plus en cours : rien n'est écrit. */
    fun changeCallConsent(device: String, change: (CallConsent) -> CallConsent): CallConsent? = synchronized(CALLS_LOCK) {
        if (device != prefs.getString(KEY_DEVICE_ID, null)) return null
        val before = callConsent ?: CallConsent(device)
        val after = change(before)
        if (after != before) prefs.edit().putString(KEY_CALLS, after.toJson()).commit()
        // Retrait, arrêt ou pause : le partage repartira du présent, jamais de l'entre-deux.
        if (after.sharing == null) CallStart.shared.clear()
        _callConsents.value = after
        after
    }

    /**
     * captured_at (epoch ms) du relevé device_status EN COURS, conservé tant que
     * l'upload n'a pas abouti. En le RÉUTILISANT lors d'un rejeu, l'upsert sur
     * (device_id, captured_at) devient idempotent : une réponse perdue puis
     * ré-émise ne crée pas de doublon. 0 = aucun relevé en attente.
     */
    var pendingStatusCapturedAt: Long
        get() = prefs.getLong(KEY_STATUS_TS, 0L)
        set(value) { prefs.edit().putLong(KEY_STATUS_TS, value).apply() }

    /** created_at (ISO) du dernier message parent déjà notifié. null = aucun. */
    var messageWatermark: String?
        get() = prefs.getString(KEY_MSG_WM, null)
        set(value) { prefs.edit().putString(KEY_MSG_WM, value).apply() }

    /**
     * L'enfant/parent a-t-il ACTIVÉ le filtrage web (VpnService) ? Persisté pour
     * pouvoir RELANCER le filtrage après un redémarrage ou une mise à jour de l'app
     * (report L8a). Mis à true quand le tunnel s'établit, false seulement sur arrêt
     * explicite (désenrôlement). Une coupure par l'enfant ou par un autre VPN
     * (onRevoke) ne le remet PAS à false (LOT 13b) : la coupure est signalée au
     * parent et à l'enfant (« Réactiver »), et le filtrage repart au redémarrage si
     * le consentement VPN d'Android existe encore.
     */
    var filterDesired: Boolean
        get() = prefs.getBoolean(KEY_FILTER_DESIRED, false)
        set(value) { prefs.edit().putBoolean(KEY_FILTER_DESIRED, value).apply() }

    /**
     * Dernier réglage de localisation LU AVEC SUCCÈS (ligne JSON brute de
     * location_settings, ou "{}" si aucune ligne). Sert de repli hors ligne : on ne
     * retombe jamais sur un défaut plus permissif après une erreur réseau.
     */
    var lastLocationSettingsJson: String?
        get() = prefs.getString(KEY_LOC_SETTINGS, null)
        set(value) { prefs.edit().putString(KEY_LOC_SETTINGS, value).apply() }

    /**
     * Pourquoi l'appareil a été désenrôlé (message affiché à l'écran d'appairage).
     *  - [SESSION_LOST] : session de l'appareil perdue (§4) ;
     *  - [DEVICE_REVOKED] : appareil invisible ou révoqué (lecture `devices`, repli
     *    LOT 12) — statut de propriétaire de l'appareil CONSERVÉ ;
     *  - [DEVICE_REMOVED] : retrait CONFIRMÉ par le serveur (RPC
     *    `device_supervision_state`, LOT 13d) — statut de propriétaire de
     *    l'appareil et administrateur RENDUS.
     */
    enum class UnenrollReason { SESSION_LOST, DEVICE_REVOKED, DEVICE_REMOVED }

    /** Identifiants de l'enrôlement courant (lecture en mémoire, sans déchiffrement). */
    data class Ids(val deviceId: String, val childId: String)

    companion object {
        @Volatile private var stateLoaded = false

        /**
         * Enrôlement COURANT (null = non enrôlé), tenu à jour par
         * [completeEnrollment] et [unenroll]. Observé par MainActivity (écran à
         * afficher, démarrage du service), lu sans déchiffrement par le VPN
         * (étiquetage du journal) et l'analyse bien-être (garde du child_id).
         */
        private val _current = MutableStateFlow<Ids?>(null)
        val current: StateFlow<Ids?> = _current.asStateFlow()

        /**
         * Dernier désenrôlement subi (null = aucun), PERSISTÉ jusqu'à ce que l'écran
         * d'appairage l'ait affiché ([acknowledgeUnenrolled]) ou un nouvel appairage.
         */
        private val _unenrolled = MutableStateFlow<UnenrollReason?>(null)
        val unenrolled: StateFlow<UnenrollReason?> = _unenrolled.asStateFlow()

        /** LOT 38 — Accord sur les appels, suivi par les écrans de l'enfant. */
        private val _callConsents = MutableStateFlow<CallConsent?>(null)
        val callConsents: StateFlow<CallConsent?> = _callConsents.asStateFlow()

        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_FAMILY_ID = "family_id"
        private const val KEY_CHILD_ID = "child_id"
        private const val KEY_MODE = "mode"
        private const val KEY_ACCESS = "access_token"
        private const val KEY_REFRESH = "refresh_token"
        private const val KEY_CALLS = "calls_consent"
        private const val KEY_STATUS_TS = "pending_status_captured_at"
        private const val KEY_MSG_WM = "message_watermark"
        private const val KEY_LOC_SETTINGS = "last_location_settings"
        private const val KEY_FILTER_DESIRED = "filter_desired"
        private const val KEY_EXPIRES_AT = "expires_at"
        private const val KEY_OBTAINED_AT = "obtained_at"
        private const val KEY_ENROLLED_AT = "enrolled_at"
        private const val KEY_LAST_VISIBLE_AT = "supervision_last_visible_at"
        private const val KEY_INVISIBLE_FROM = "supervision_invisible_from"
        private const val KEY_VIS_TOKEN = "supervision_process_token"
        private const val KEY_VIS_BOOT = "supervision_boot"
        private const val KEY_VIS_CHECK_AT = "supervision_last_check_at"
        private const val KEY_VIS_CHECK_ELAPSED = "supervision_last_check_elapsed"
        private const val KEY_INVISIBLE_GAPS = "supervision_invisible_gaps"
        private const val KEY_PURGED_THROUGH = "supervision_gaps_purged_through"
        private const val KEY_INVISIBLE_HIGH = "supervision_invisible_high"
        private const val KEY_CLOCK_SHIFT = "supervision_clock_shift"   // LOT 17
        private const val KEY_SUPERVISION_STOP = "supervision_stop_state"
        private const val KEY_SUPERVISION_REPORTED = "supervision_reported_state"
        private const val KEY_SUPERVISION_REPORTED_AT = "supervision_reported_at"
        private const val KEY_SOS_PREV_WALL = "sos_prev_started_wall"
        private const val KEY_SOS_PREV_CONSUMED = "sos_prev_consumed"
        private const val KEY_SOS_LOCAL_WALL = "sos_local_started_wall"
        private const val KEY_SOS_LOCAL_CONSUMED = "sos_local_consumed"
        private const val KEY_SOS_PREV_ID = "sos_prev_id"
        private const val KEY_SOS_PREV_BOOT = "sos_prev_boot"
        private const val KEY_SOS_PREV_ELAPSED = "sos_prev_started_elapsed"

        /** Jeton de CE processus : un processus neuf est une coupure (VisibilityGaps). */
        private val PROCESS_TOKEN: String = java.util.UUID.randomUUID().toString()
        private const val KEY_SOS_LOCAL_ID = "sos_local_id"
        private const val KEY_SOS_LOCAL_BOOT = "sos_local_boot"
        private const val KEY_SOS_LOCAL_ELAPSED = "sos_local_started_elapsed"
        private const val KEY_PENDING_OBTAINED_AT = "pending_obtained_at"
        private const val KEY_PENDING_ACCESS = "pending_access_token"
        private const val KEY_PENDING_REFRESH = "pending_refresh_token"
        private const val KEY_PENDING_EXPIRES_AT = "pending_expires_at"
        private const val KEY_PENDING_USER_ID = "pending_user_id"
        private const val KEY_PAIRING_BLOCKED_UNTIL = "pairing_blocked_until"
        private const val KEY_UNENROLL_REASON = "unenroll_reason"
        private const val KEY_UNENROLL_MAJORITY = "unenroll_majority"
        private const val KEY_CLOCK_ANCHOR_WALL = "clock_anchor_wall"
        private const val KEY_CLOCK_ANCHOR_ELAPSED = "clock_anchor_elapsed"
        private const val KEY_CLOCK_ANCHOR_BOOT = "clock_anchor_boot"
        private const val KEY_CLOCK_CHANGES = "clock_changes"
        private const val KEY_CLOCK_CHANGE_WALLS = "clock_change_walls"
        private const val KEY_CLOCK_ANCHOR_PROCESS = "clock_anchor_process"
        private const val KEY_CLOCK_CLOSED = "clock_closed"
        private const val KEY_CLOCK_WORST_FLOOR = "clock_worst_floor"
        private const val KEY_CLOCK_SEQ = "clock_seq"
        private const val CLOCK_TAG = "Horloge"
        private const val KEY_CLOCK_WORST_SEQ = "clock_worst_seq"
        private const val KEY_CLOCK_LEGACY_SEQ = "clock_legacy_seq"
        private const val KEY_CLOCK_BLOCK_MIN = "clock_block_min"
        private const val KEY_CLOCK_BLOCK_MAX = "clock_block_max"
        private const val KEY_CLOCK_LEGACY_SHIFT = "clock_legacy_shift"
        private const val KEY_INVISIBLE_FROM_SEQ = "supervision_invisible_from_seq"
        private const val KEY_LAST_VISIBLE_SEQ = "supervision_last_visible_seq"
        private const val KEY_PURGED_FROM_SEQ = "supervision_purged_from_seq"
        private const val KEY_PURGED_LAST_TO = "supervision_purged_last_to"
        private const val KEY_PURGED_TO_SEQ = "supervision_purged_to_seq"

        /**
         * Verrou COMMUN des constats (VisibilityGaps, ClockRebase) : boucle du service, tâche
         * de fond, relevés et récepteurs créent chacun leur SupervisionStore ; sans lui, deux
         * constats simultanés liraient le même état et l'un effacerait l'autre.
         */
        private val OBSERVE_LOCK = Any()

        /** Accord des appels : lire puis écrire en une fois (relevé, synchronisation, écran). */
        private val CALLS_LOCK = Any()
        private const val KEY_TEARDOWN_PENDING = "unenroll_teardown_pending"
        private const val KEY_TEARDOWN_REASON = "unenroll_teardown_reason"
    }
}
