package fr.controleparental.child.attention

import android.content.Context
import android.media.AudioAttributes
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import fr.controleparental.child.R
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale

/**
 * Bouton « Écouter » : lit un message des parents à voix haute, pour un enfant qui lit mal.
 *
 * Seulement quand l'enfant appuie (un message lu tout seul en classe serait gênant), au volume
 * du son du téléphone. La voix est celle d'Android, choisie parmi celles qui marchent SANS
 * réseau : le texte ne quitte pas le téléphone. Aucun micro, aucune autorisation.
 */
object MessageReader {

    enum class Phase { IDLE, PREPARING, SPEAKING, UNAVAILABLE }

    /** [key] : message concerné (deux boutons à l'écran ne changent pas ensemble). */
    data class State(val phase: Phase = Phase.IDLE, val key: String? = null) {
        fun of(k: String): Phase = if (key == k) phase else Phase.IDLE
    }

    fun labelRes(phase: Phase): Int = when (phase) {
        Phase.IDLE -> R.string.message_listen
        Phase.PREPARING, Phase.SPEAKING -> R.string.message_listen_stop
        Phase.UNAVAILABLE -> R.string.message_listen_unavailable
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private var engine: TextToSpeech? = null

    /** Lit [text], ou s'arrête si c'est déjà lui qui est lu. Fil principal. */
    @Synchronized
    fun toggle(context: Context, key: String, text: String) {
        val now = _state.value
        val same = now.key == key && (now.phase == Phase.SPEAKING || now.phase == Phase.PREPARING)
        stop()
        if (same || text.isBlank()) return
        _state.value = State(Phase.PREPARING, key)
        var created: TextToSpeech? = null
        val tts = runCatching {
            TextToSpeech(context.applicationContext) { status -> onReady(created, status, key, text) }
        }.getOrElse { return unavailable(key) }
        created = tts
        // Moteur absent : la réponse est arrivée pendant la création, rien à garder.
        if (_state.value == State(Phase.PREPARING, key)) engine = tts else runCatching { tts.shutdown() }
    }

    @Synchronized
    private fun onReady(tts: TextToSpeech?, status: Int, key: String, text: String) {
        // Arrêté, ou autre message demandé, pendant la préparation. `tts` null : échec immédiat du moteur.
        if (_state.value != State(Phase.PREPARING, key) || (tts != null && tts !== engine)) return
        if (tts == null || status != TextToSpeech.SUCCESS || !useOfflineFrench(tts)) return unavailable(key)
        tts.setAudioAttributes(
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
        )
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) = Unit
            override fun onDone(id: String?) { if (id == key) finished(tts, key) }
            // Voix en panne : le dire. Revenir à « Écouter » sans un mot ferait croire que l'appui n'a rien fait.
            @Deprecated("Remplacé par onError(id, code)")
            override fun onError(id: String?) = failed(tts, key)
        })
        // Une longue liste de règles peut dépasser la limite d’Android. Seul le
        // dernier morceau termine la lecture, un arrêt vide toute la file.
        val parts = pieces(text, TextToSpeech.getMaxSpeechInputLength())
        _state.value = State(Phase.SPEAKING, key)
        for ((i, part) in parts.withIndex()) {
            val mode = if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
            val id = if (i == parts.lastIndex) key else "$key-$i"
            if (tts.speak(part, mode, null, id) != TextToSpeech.SUCCESS) return unavailable(key)
        }
    }

    internal fun pieces(text: String, limit: Int): List<String> = buildList {
        require(limit >= 2)
        var start = 0
        while (text.length - start > limit) {
            val boundary = start + limit
            var end = text.lastIndexOf(' ', boundary - 1).takeIf { it > start }?.plus(1) ?: boundary
            if (text[end - 1].isHighSurrogate()) end--
            add(text.substring(start, end))
            start = end
        }
        add(text.substring(start))
    }

    private fun useOfflineFrench(tts: TextToSpeech): Boolean = runCatching {
        val french = tts.setLanguage(Locale.FRANCE) >= TextToSpeech.LANG_AVAILABLE
        val current = tts.voice
        when {
            !french -> false
            current != null && !current.isNetworkConnectionRequired -> true
            else -> pickOffline(tts.voices.orEmpty())?.let { tts.setVoice(it) == TextToSpeech.SUCCESS } ?: false
        }
    }.getOrDefault(false)

    private fun pickOffline(voices: Set<Voice>): Voice? = voices
        .filter { it.locale.language == "fr" && !it.isNetworkConnectionRequired && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty() }
        .maxByOrNull { it.quality }

    @Synchronized
    private fun finished(tts: TextToSpeech, key: String) {
        if (tts !== engine) return
        release()
        if (_state.value.key == key) _state.value = State()
    }

    /** Un arrêt voulu a déjà rendu le moteur : son erreur tardive ne change rien. */
    @Synchronized
    private fun failed(tts: TextToSpeech, key: String) {
        if (tts === engine) unavailable(key)
    }

    private fun unavailable(key: String) {
        release()
        _state.value = State(Phase.UNAVAILABLE, key)
    }

    /** Message fermé, écran quitté, sonnerie : la voix se tait aussitôt. */
    @Synchronized
    fun stop() {
        release()
        _state.value = State()
    }

    private fun release() {
        val old = engine ?: return
        engine = null
        runCatching { old.stop() }
        runCatching { old.shutdown() }
    }
}
