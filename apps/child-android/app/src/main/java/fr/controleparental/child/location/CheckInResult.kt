package fr.controleparental.child.location

/** Issue d'un check-in de position à la demande (commande `locate`). */
enum class CheckInResult {
    /** Position envoyée. */
    SENT,
    /** Notification de supervision non visible : aucune collecte (invariant LOT 12b). */
    SUPERVISION_NOT_VISIBLE,
    /** Le parent a désactivé le partage de position pour cet enfant. */
    SHARING_OFF,
    /** Autorisation de position refusée sur le téléphone. */
    NO_PERMISSION,
    /** Aucune position obtenue (localisation éteinte, pas de signal). */
    NO_FIX,
    /** Position obtenue mais envoi impossible (réseau, refus du serveur). */
    UPLOAD_FAILED,
}
