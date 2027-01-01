package fr.controleparental.child.location

/**
 * LOT 24 — Nouvel appui sur « SOS » alors qu'un SOS est déjà lancé sur CET appareil
 * (constat du 10/12/2026 : trois appuis en 11 s avaient créé trois épisodes actifs).
 *
 * Décision PURE (testée en JVM — SosRepeatTest). Le SOS n'est JAMAIS bloqué ni retardé :
 *  - [Decision.New] : aucun SOS local en cours → un nouvel épisode, comme avant ;
 *  - [Decision.Retry] : l'envoi du SOS en cours a échoué sans certitude (réseau) → on le
 *    renvoie AUSSITÔT sous le MÊME identifiant (upsert idempotent : jamais de doublon),
 *    c'est la « file locale » du SOS hors ligne ;
 *  - [Decision.Reuse] : le SOS en cours est parti (ou part) → on le renvoie aussi sous
 *    le même identifiant (sans effet s'il existe déjà), et l'enfant lit « Ton SOS est
 *    déjà lancé ». Si le serveur répond qu'il était clos, l'écran en crée aussitôt un
 *    nouveau ([newAfterReuse]).
 * Un SOS est « en cours » s'il est dans sa fenêtre de diffusion en direct ([SosWindow],
 * temps écoulé, même démarrage) et que l'écran ne le sait pas clos. Un refus CERTAIN
 * (4xx) de ce SOS donne un nouvel épisode. L'appel d'urgence (112) n'est pas concerné.
 */
object SosRepeat {

    sealed interface Decision {
        data object New : Decision
        data class Retry(val id: String) : Decision
        data class Reuse(val id: String) : Decision
    }

    /**
     * @param localId SOS local courant (null : aucun) ;
     * @param inWindow ce SOS est dans sa fenêtre de diffusion (SosWindow.isLive) ;
     * @param knownResolved l'écran a lu ce SOS clos (par un parent ou par l'enfant) ;
     * @param failedId SOS dont l'échec d'envoi est affiché (null : aucun) ;
     * @param certainFailures SOS refusés avec certitude (4xx), mémorisés sur le téléphone.
     */
    fun decide(
        localId: String?,
        inWindow: Boolean,
        knownResolved: Boolean,
        failedId: String?,
        certainFailures: Set<String>,
    ): Decision = when {
        localId.isNullOrEmpty() || !inWindow || knownResolved -> Decision.New
        localId in certainFailures -> Decision.New
        failedId == localId -> Decision.Retry(localId)
        else -> Decision.Reuse(localId)
    }

    /**
     * Après le renvoi ACCEPTÉ d'un SOS réutilisé et la lecture de son état : faut-il en créer
     * un NOUVEAU tout de suite ? Oui s'il est clos côté serveur (le parent l'avait clos sans que
     * l'écran le sache encore). Oui aussi si le serveur ne le connaît pas alors qu'il vient
     * d'accepter son renvoi : ce SOS a été effacé de l'historique, et un identifiant effacé est
     * ignoré en silence (0086) — garder l'ancien perdrait l'alerte à CHAQUE appui. Lecture
     * impossible : on garde le SOS en cours (le suivi de l'écran dira la vérité).
     */
    fun newAfterReuse(read: SosDelivery.Read): Boolean = when (read) {
        is SosDelivery.Read.Ok -> SosDelivery.stage(read.snapshot) == SosDelivery.Stage.RESOLVED
        SosDelivery.Read.Absent -> true
        SosDelivery.Read.Error -> false
    }

    /** Durée d'affichage de « Ton SOS est déjà lancé » après le dernier appui répété. */
    const val NOTICE_MS = 20_000L

    /** Le message « déjà lancé » est-il encore affiché ? (temps écoulé, monotone). */
    fun noticeVisible(shownAtElapsedMs: Long?, nowElapsedMs: Long): Boolean =
        shownAtElapsedMs != null && nowElapsedMs - shownAtElapsedMs in 0 until NOTICE_MS
}
