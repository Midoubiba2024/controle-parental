package fr.controleparental.child.safety

import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Pause de confidentialité (K8) CONNUE DU PROCESSUS, en mémoire.
 *
 * L'écouteur de notifications décide sur un instantané des réglages rafraîchi toutes
 * les 2 minutes (aucune lecture des préférences chiffrées dans le rappel). Sans cet
 * état partagé, une pause posée par l'ado dans « Mes données » n'était respectée
 * qu'au rafraîchissement suivant : des notifications reçues PENDANT la pause étaient
 * encore analysées (défaut S11.5 trouvé par le téléphone virtuel, LOT 13c).
 *
 * Toute écriture de [SafetyCache.pauseActive] (pause posée ou levée par l'ado, état
 * relu du serveur) met cet état à jour dans le même processus, à l'instant même ; il
 * prime sur l'instantané de l'écouteur. L'écran suit le même état ([state], LOT 36) :
 * ce que l'enfant lit est ce que l'écouteur applique.
 */
object PrivacyPauseState {

    private val known = MutableStateFlow<Boolean?>(null)
    private val changes = AtomicLong()

    /** La pause connue du processus ; null tant que rien n'a été lu ni écrit. */
    val state: StateFlow<Boolean?> = known.asStateFlow()

    /** Nouvel état de la pause, à l'instant où il change. */
    fun update(active: Boolean) {
        known.value = active
        changes.incrementAndGet()
    }

    /** Repère pris AVANT une relecture du serveur (voir [unchangedSince]). */
    fun version(): Long = changes.get()

    /**
     * Aucun changement de la pause depuis [version] ? Une relecture du serveur commencée
     * AVANT que l'ado pose (ou lève) sa pause ne doit pas écraser son geste avec une
     * réponse déjà périmée.
     */
    fun unchangedSince(version: Long): Boolean = changes.get() == version

    /** Désenrôlement : plus rien de connu, l'instantané redevient la seule source. */
    fun forget() { known.value = null }

    /** La pause est-elle active ? L'état connu en mémoire prime sur l'instantané périodique. */
    fun isActive(snapshot: Boolean): Boolean = known.value ?: snapshot

    /**
     * Garde de l'écouteur avant toute analyse : config synchronisée pour CET enrôlement,
     * consentement et profil ado, et AUCUNE pause de confidentialité.
     */
    fun allowsAnalysis(sameEnrollment: Boolean, synced: Boolean, active: Boolean, pausedSnapshot: Boolean): Boolean =
        sameEnrollment && synced && active && !isActive(pausedSnapshot)
}
