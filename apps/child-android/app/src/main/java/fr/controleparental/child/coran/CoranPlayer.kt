package fr.controleparental.child.coran

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import java.io.File
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

/** Ce que l'enfant a demandé d'écouter. [repeat] : un silence après chaque aya, pour la répéter. */
data class ListeningPlan(val sura: Int, val ayas: IntRange, val repeat: Boolean) {
    /** Le silence dure un peu plus que l'aya elle-même : l'enfant récite moins vite. */
    fun pauseMs(ayaMs: Long): Long = if (repeat) (ayaMs * 13 / 10).coerceIn(2_500L, 45_000L) else 0L
}

enum class ListeningStep { IDLE, LOADING, PLAYING, YOUR_TURN, UNAVAILABLE }

/** [aya] : aya en cours (ou celle dont le son manque) ; null à l'arrêt. */
data class ListeningUi(val step: ListeningStep = ListeningStep.IDLE, val sura: Int = 0, val aya: Int? = null) {
    val active: Boolean get() = step == ListeningStep.LOADING || step == ListeningStep.PLAYING || step == ListeningStep.YOUR_TURN
}

/**
 * Écoute de la récitation, aya après aya, tant que l'écran du Coran est ouvert. Un appel, une
 * sonnerie ou un autre son l'arrête (elle ne reprend pas toute seule). Aucun micro.
 */
class CoranPlayer(context: Context, private val scope: CoroutineScope, private val store: RecitationStore) {
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        .setWillPauseWhenDucked(true)
        .setOnAudioFocusChangeListener { if (it < 0) stop() }
        .build()
    private val state = MutableStateFlow(ListeningUi())
    val ui: StateFlow<ListeningUi> = state
    private var job: Job? = null

    fun start(plan: ListeningPlan) {
        stop()
        if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return
        // Arrêtée en route, l'écoute ne touche plus à rien : stop() a déjà rendu le son.
        job = scope.launch {
            state.value = listen(plan)
            audio.abandonAudioFocusRequest(focus)
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        audio.abandonAudioFocusRequest(focus)
        state.value = ListeningUi()
    }

    private suspend fun listen(plan: ListeningPlan): ListeningUi {
        for (aya in plan.ayas) {
            val ref = AyaRef(plan.sura, aya)
            val missing = ListeningUi(ListeningStep.UNAVAILABLE, plan.sura, aya)
            state.value = ListeningUi(ListeningStep.LOADING, plan.sura, aya)
            val file = withContext(Dispatchers.IO) { store.obtain(ref) } ?: return missing
            // L'aya suivante se prépare pendant celle-ci : pas de trou dans la récitation.
            if (aya < plan.ayas.last) scope.launch(Dispatchers.IO) { store.obtain(AyaRef(plan.sura, aya + 1)) }
            state.value = ListeningUi(ListeningStep.PLAYING, plan.sura, aya)
            val duration = try {
                play(file)
            } catch (_: IOException) {
                file.delete()   // abîmé depuis son contrôle : il sera repris à la prochaine écoute
                return missing
            }
            val pause = plan.pauseMs(duration)
            if (pause > 0) {
                state.value = ListeningUi(ListeningStep.YOUR_TURN, plan.sura, aya)
                delay(pause)
            }
        }
        return ListeningUi()
    }

    /** Joue le fichier jusqu'au bout et rend sa durée ; l'annulation coupe le son aussitôt. */
    private suspend fun play(file: File): Long = suspendCancellableCoroutine { waiting ->
        val player = MediaPlayer()
        waiting.invokeOnCancellation { runCatching { player.release() } }
        try {
            player.setAudioAttributes(attributes)
            player.setOnPreparedListener { it.start() }
            player.setOnCompletionListener {
                val duration = it.duration.toLong()
                it.release()
                if (waiting.isActive) waiting.resume(duration)
            }
            player.setOnErrorListener { failed, _, _ ->
                failed.release()
                if (waiting.isActive) waiting.resumeWithException(IOException("son illisible"))
                true
            }
            player.setDataSource(file.path)
            player.prepareAsync()
        } catch (e: IOException) {
            player.release()
            if (waiting.isActive) waiting.resumeWithException(e)
        }
    }
}
