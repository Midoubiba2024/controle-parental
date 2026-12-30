package fr.controleparental.child.enforce

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

object DialerIntent {
    enum class Foreground { DIALER, OWN_APP, OTHER, UNKNOWN }

    class Recovery(
        val foreground: () -> Foreground,
        val beforeRetry: (Foreground) -> Boolean = { true },
        val onRetrySuccess: () -> Unit = {},
        val onRetryFailed: () -> Unit = {},
    )

    private val recoveryScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val generation = AtomicLong()

    fun open(context: Context, number: String?, locked: Boolean = false, recovery: Recovery? = null): Boolean {
        val ownGeneration = generation.incrementAndGet()
        val opened = open(number, locked, callInProgress(context)) { context.startActivity(it) }
        if (opened && recovery != null) verifyOnce(context, number, locked, recovery, ownGeneration)
        return opened
    }

    /**
     * CLEAR_TASK fait du numéro l'intent de base, mais son activité neuve peut être supprimée
     * si le composeur meurt aussitôt : une seule reprise courte répare cette course, jamais
     * pendant un appel ni lorsque le premier plan est inconnu.
     */
    private fun verifyOnce(context: Context, number: String?, locked: Boolean, recovery: Recovery, ownGeneration: Long) {
        recoveryScope.launch {
            delay(VERIFY_AFTER_MS)
            val foreground = runCatching { recovery.foreground() }.getOrDefault(Foreground.UNKNOWN)
            if (!shouldRetry(foreground, callInProgress(context), alreadyRetried = false)) return@launch
            withContext(Dispatchers.Main.immediate) {
                if (generation.get() != ownGeneration || !recovery.beforeRetry(foreground)) return@withContext
                val reopened = open(number, locked, callInProgress = false) { context.startActivity(it) }
                if (reopened) recovery.onRetrySuccess() else recovery.onRetryFailed()
            }
        }
    }

    internal fun shouldRetry(foreground: Foreground, callInProgress: Boolean, alreadyRetried: Boolean): Boolean =
        !alreadyRetried && !callInProgress && (foreground == Foreground.OTHER || foreground == Foreground.OWN_APP)

    internal fun open(number: String?, locked: Boolean, callInProgress: Boolean, start: (Intent) -> Unit): Boolean {
        for (intent in intents(number, locked, callInProgress)) {
            try {
                start(intent)
                return true
            } catch (_: RuntimeException) {
            }
        }
        return false
    }

    internal fun intents(number: String?, locked: Boolean, callInProgress: Boolean): List<Intent> {
        val data = number?.let { Uri.parse("tel:$it") }
        val actions = buildList {
            if (locked) add(ACTION_EMERGENCY_DIAL)
            add(Intent.ACTION_DIAL)
        }
        val flags = if (callInProgress) {
            listOf(Intent.FLAG_ACTIVITY_NEW_TASK)
        } else {
            listOf(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK, Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return actions.flatMap { action -> flags.map { Intent(action, data).setFlags(it) } }
    }

    private fun callInProgress(context: Context): Boolean = runCatching {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        RingPolicy.callInProgress(audio.mode)
    }.getOrDefault(true)

    private const val VERIFY_AFTER_MS = 700L
    private const val ACTION_EMERGENCY_DIAL = "com.android.phone.EmergencyDialer.DIAL"
}
