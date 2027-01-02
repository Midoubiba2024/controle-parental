package fr.controleparental.child.sync

import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import fr.controleparental.child.sync.DeviceWakeClient.UnavailableReason
import fr.controleparental.child.sync.DeviceWakeClient.WakeStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Une inscription à la fois, y compris si le démarrage du service, l'écran et la mise
 * à jour coïncident. Le minuteur ne réveille pas le téléphone. Si Android tue le
 * processus, le service ou le travail périodique reprend à l'échéance mémorisée.
 */
internal class WakeRegistration(
    private val prefs: SharedPreferences,
    private val now: () -> Long = System::currentTimeMillis,
    private val retry: () -> Unit,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val timer = Runnable { onTimer() }

    // Un flux, jamais un état Compose : le service crée cet objet sur un autre fil, et un état
    // Compose né pendant que l'écran se dessine y est illisible (l'application s'arrêtait).
    private val state = MutableStateFlow(readStatus())
    val statuses: StateFlow<WakeStatus> = state.asStateFlow()

    init {
        schedule()
    }

    fun uses(storage: SharedPreferences): Boolean = prefs === storage

    fun stopTimer() = handler.removeCallbacks(timer)

    private fun readStatus(): WakeStatus = when (prefs.getString(STATE, null)) {
        "active" -> if (prefs.getString(ENDPOINT, null).isNullOrBlank()) WakeStatus.Pending else WakeStatus.Active
        "unavailable" -> WakeStatus.Unavailable(UnavailableReason.fromCode(prefs.getString(REASON, null)))
        else -> WakeStatus.Pending
    }

    @Synchronized
    fun status(): WakeStatus {
        expire()
        return state.value
    }

    /** La v588 bloquée n'a aucune échéance. MY_PACKAGE_REPLACED peut repartir immédiatement. */
    @Synchronized
    fun begin(): Boolean {
        expire()
        if (remaining() in 1..BACKOFF.last()) return false
        waitFor(UnavailableReason.NETWORK)
        return true
    }

    /** Une panne pendant la relecture de la clé ne révoque pas l'adresse déjà acceptée. */
    @Synchronized
    fun keyRequestFailed() {
        val previous = prefs.getString(ENDPOINT, null)
        if (previous.isNullOrBlank()) fail(UnavailableReason.NETWORK) else active(previous)
    }

    /** Distinguer le distributeur muet d'un appel au serveur qui n'aboutit pas. */
    @Synchronized
    fun waitFor(timeoutReason: UnavailableReason) {
        prefs.edit()
            .putString(STATE, "pending")
            .putString(REASON, timeoutReason.code)
            .putLong(DEADLINE, now() + TIMEOUT)
            .apply()
        state.value = WakeStatus.Pending
        schedule()
    }

    @Synchronized
    fun fail(reason: UnavailableReason, at: Long = now()) {
        val step = prefs.getInt(STEP, 0).coerceIn(0, BACKOFF.lastIndex)
        prefs.edit()
            .putString(STATE, "unavailable")
            .putString(REASON, reason.code)
            .putLong(DEADLINE, at + BACKOFF[step])
            .putInt(STEP, (step + 1).coerceAtMost(BACKOFF.lastIndex))
            .remove(ENDPOINT)
            .apply()
        state.value = WakeStatus.Unavailable(reason)
        schedule()
    }

    /** Un retour tardif reste valide, même pendant le délai avant le prochain essai. */
    @Synchronized
    fun active(endpoint: String) {
        prefs.edit().clear()
            .putString(STATE, "active")
            .putString(ENDPOINT, endpoint)
            .putLong(DEADLINE, now() + BACKOFF.first())
            .apply()
        state.value = WakeStatus.Active
        stopTimer()
    }

    @Synchronized
    fun clear() {
        stopTimer()
        prefs.edit().clear().apply()
        state.value = WakeStatus.Pending
    }

    private fun remaining(): Long = prefs.getLong(DEADLINE, 0L) - now()

    private fun expire() {
        if (prefs.getString(STATE, null) != "pending") return
        val deadline = prefs.getLong(DEADLINE, 0L)
        val left = deadline - now()
        if (left !in 1..TIMEOUT) {
            fail(UnavailableReason.fromCode(prefs.getString(REASON, null)), minOf(deadline, now()))
        }
    }

    private fun schedule() {
        stopTimer()
        if (prefs.contains(DEADLINE) && state.value != WakeStatus.Active) {
            handler.postDelayed(timer, remaining().coerceIn(0L, BACKOFF.last()))
        }
    }

    @Synchronized
    private fun onTimer() {
        if (remaining() in 1..BACKOFF.last()) {
            schedule()
            return
        }
        when (state.value) {
            WakeStatus.Pending -> expire()
            is WakeStatus.Unavailable -> retry()
            WakeStatus.Active -> Unit
        }
    }

    private companion object {
        const val STATE = "wake_state"
        const val REASON = "wake_reason"
        const val ENDPOINT = "registered_endpoint"
        const val STEP = "retry_step"
        const val DEADLINE = "deadline_ms"
        const val TIMEOUT = 60_000L
        val BACKOFF = longArrayOf(15 * 60_000L, 60 * 60_000L, 6 * 60 * 60_000L)
    }
}
