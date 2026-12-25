package fr.controleparental.child.safety

import java.time.Instant
import java.time.OffsetDateTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * LOT 36 — Bouton « Mettre en pause » / « Reprendre l'analyse » (analyse de bien-être,
 * profils préado et ado), et envoi de l'état de l'analyse aux parents.
 *
 *  * « Envoi… » dès l'appui ; un second appui pendant l'envoi ne relance rien ;
 *  * l'écran change dès que l'ÉCRITURE est confirmée ; dire aux parents que l'analyse tourne
 *    ou non part ensuite, en arrière-plan ;
 *  * un échec se voit, et se réessaie d'un nouvel appui.
 *
 * UNE SEULE FILE ([line]) pour les écritures de la pause ET l'état envoyé aux parents : une
 * reprise n'est écrite qu'une fois terminé l'envoi « inactif » de la pause qu'elle clôt, et
 * l'état est relu au moment de partir. Un « inactif » arrivé après la reprise serait lu par le
 * serveur (migration 0041) comme une analyse coupée : fausse alerte aux parents.
 *
 * Aucune dépendance Android : le réseau ([Server]) et le téléphone ([Phone]) sont fournis par
 * [SafetyPauses], ou par les essais. [scope] : celle du processus, pour que quitter l'écran ou
 * tourner le téléphone n'interrompe pas un envoi.
 */
class SafetyPauseController(
    private val server: Server,
    private val phone: Phone,
    private val scope: CoroutineScope,
    private val line: Mutex,
) {
    enum class Action { PAUSE, RESUME }

    /** Ce que montre le bouton : l'appui en cours d'envoi, ou le dernier qui n'a pas pu être enregistré. */
    data class State(val sending: Action? = null, val failed: Action? = null) {
        /**
         * Échec encore vrai, à dire à l'enfant : « l'analyse reste en pause » n'a plus de sens si la
         * pause a été close entre-temps (réponse perdue, puis état relu du serveur).
         */
        fun failure(pauseActive: Boolean): Action? = failed?.takeIf { (it == Action.RESUME) == pauseActive }
    }

    /** Écritures et lectures sur le serveur ; un code d'erreur est celui de SupabaseClient (`http_<statut>…`). */
    interface Server {
        /** Ouvre une pause pour cet appareil ; null = enregistrée. */
        suspend fun openPause(): String?

        /** Clôt TOUTES les pauses ouvertes de l'enfant, celle d'un ancien appareil comprise ; null = fait. */
        suspend fun closePauses(endedAt: Instant): String?

        /** Heure de début de chaque pause encore ouverte de l'enfant ; null = illisible. */
        suspend fun openPausesSince(): List<String>?

        suspend fun reportStatus(active: Boolean)
    }

    interface Phone {
        fun now(): Instant

        /** État CONFIRMÉ de la pause, gardé sur le téléphone (écouteur de notifications, écran). */
        suspend fun savePause(active: Boolean)

        /** L'analyse tourne-t-elle à cet instant (activée, profil, accès aux notifications, pas de pause) ? */
        fun analysisActive(): Boolean
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** « Mettre en pause ». Faux : un envoi est déjà en cours, rien n'est relancé. */
    fun pause(): Boolean = press(Action.PAUSE)

    /** « Reprendre l'analyse ». Faux : un envoi est déjà en cours, rien n'est relancé. */
    fun resume(): Boolean = press(Action.RESUME)

    private fun press(action: Action): Boolean {
        // Posé d'un seul tenant, AVANT tout appel réseau : « Envoi… » est immédiat, et de deux
        // appuis rapprochés un seul part.
        val before = _state.value
        if (before.sending != null || !_state.compareAndSet(before, State(sending = action))) return false
        scope.launch {
            var saved = false
            try {
                saved = line.withLock {
                    val done = if (action == Action.PAUSE) openPause() else closePauses()
                    if (done) phone.savePause(active = action == Action.PAUSE)
                    done
                }
            } catch (_: Exception) {
                // Panne inattendue (stockage…) : échec affiché, le bouton reste utilisable.
            } finally {
                _state.value = if (saved) State() else State(failed = action)
            }
            if (saved) reportStatus()
        }
        return true
    }

    /**
     * Dit aux parents si l'analyse tourne, en arrière-plan et à son tour dans la file. La valeur
     * est lue juste avant l'envoi. [stopped] : l'écouteur vient d'être déconnecté, l'analyse ne
     * tourne plus même si l'accès reste accordé.
     */
    fun reportStatus(stopped: Boolean = false) {
        scope.launch {
            runCatching { line.withLock { server.reportStatus(active = !stopped && phone.analysisActive()) } }
        }
    }

    /**
     * « Déjà en pause » (une seule pause ouverte par appareil : 409) est bien ce que l'enfant demande.
     * Autre échec : la réponse s'est peut-être perdue, on regarde si la pause est ouverte. Sinon
     * l'analyse continuerait pendant que les parents voient une pause.
     */
    private suspend fun openPause(): Boolean {
        val error = server.openPause() ?: return true
        return error.startsWith("http_409") || !server.openPausesSince().isNullOrEmpty()
    }

    /**
     * Clôt la pause. En cas d'échec, on regarde ce qu'il en est vraiment : plus aucune pause
     * ouverte = réussite (réponse perdue) ; sinon UN nouvel essai, avec une heure de fin que le
     * serveur accepte même si l'horloge du téléphone retarde ([endedAt]).
     */
    private suspend fun closePauses(): Boolean {
        if (server.closePauses(phone.now()) == null) return true
        val since = server.openPausesSince() ?: return false
        return since.isEmpty() || server.closePauses(endedAt(phone.now(), since)) == null
    }

    companion object {
        /**
         * Filtre des pauses encore ouvertes de l'ENFANT, et non de l'appareil : après un réappairage,
         * la pause posée sur l'ancien appareil resterait ouverte, et l'analyse suspendue sans fin.
         */
        fun openPausesOf(childId: String): String = "child_id=eq.$childId&ended_at=is.null"

        /**
         * Heure de fin envoyée : la plus tardive de l'horloge du téléphone et des débuts de pause
         * ([since], heures du serveur). Une pause ne peut pas finir avant d'avoir commencé
         * (contrainte de la base), or l'horloge d'un téléphone retarde parfois de plusieurs secondes.
         */
        fun endedAt(now: Instant, since: List<String>): Instant =
            since.mapNotNull { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }
                .fold(now) { latest, start -> maxOf(latest, start) }
    }
}
