package fr.controleparental.child.enforce

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri

object DialerIntent {
    fun open(context: Context, number: String?, locked: Boolean = false): Boolean {
        val callInProgress = runCatching {
            val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            RingPolicy.callInProgress(audio.mode)
        }.getOrDefault(true)
        return open(number, locked, callInProgress) { context.startActivity(it) }
    }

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
        // Composeur déjà ouvert puis tué au dégel : Android le relance depuis l'intent
        // de base, donc avec notre numéro. Pendant un appel, on ne vide jamais sa tâche.
        val flags = if (callInProgress) {
            listOf(Intent.FLAG_ACTIVITY_NEW_TASK)
        } else {
            listOf(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK, Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return actions.flatMap { action -> flags.map { Intent(action, data).setFlags(it) } }
    }

    private const val ACTION_EMERGENCY_DIAL = "com.android.phone.EmergencyDialer.DIAL"
}
