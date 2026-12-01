package fr.controleparental.child.location

/**
 * LOT 14 — Décisions PURES de la carte SOS de l'écran « Mes données » : échec
 * d'envoi (gardé à la recréation de l'écran, et mémorisé sur le téléphone s'il est
 * certain), conseil d'appel gardé à la recréation de l'écran, appareil sans
 * téléphone. Aucune dépendance Android : testées en JVM (SosCardTest).
 */
object SosCard {

    /** Après un appui sur « SOS » : l'échec affiché porte l'id du SOS TENTÉ (null s'il est parti). */
    fun failedAfterAttempt(ok: Boolean, attemptedId: String): String? = if (ok) null else attemptedId

    /**
     * Après une lecture de l'état du SOS [readId] : l'échec affiché n'est retiré que
     * si le serveur connaît le SOS TENTÉ lui-même (envoi arrivé en retard) — jamais
     * par la lecture d'un autre SOS (l'ancien, suivi de nouveau après un refus).
     */
    fun failedAfterRead(failedId: String?, readId: String, read: SosDelivery.Read): String? =
        if (failedId == readId && read is SosDelivery.Read.Ok) null else failedId

    /**
     * Refus CERTAIN de l'envoi d'un SOS : une réponse 4xx a été reçue (format
     * `http_4xx` ou `http_4xx:<code>`), le SOS n'existe pas côté serveur. Réseau
     * (`http_0`), serveur (5xx), session (`refresh_…`, `not_enrolled`…) : incertain
     * — le SOS est peut-être créé, il reste suivi et rien n'est mémorisé.
     */
    fun certainRefusal(errorCode: String): Boolean = errorCode.startsWith("http_4")

    /**
     * Échec à afficher quand l'écran (re)démarre : celui gardé à la rotation
     * ([saved]), sinon le refus CERTAIN mémorisé sur le téléphone ([persisted] :
     * id tenté → heure murale) le plus récent encore valable (FOLLOW_MAX_MS au plus).
     * Survit ainsi à la mort du processus et à la réouverture de l'écran.
     */
    fun failureAtStart(saved: String?, persisted: Map<String, Long>, nowWallMs: Long): String? =
        saved ?: persisted.filterValues { SosFollow.persistedValid(nowWallMs, it) }.maxByOrNull { it.value }?.key

    /**
     * Refus mémorisés après une lecture de l'état du SOS [readId] : seule une lecture
     * RÉUSSIE de CE SOS (le serveur le connaît) efface le sien ; la lecture d'un autre
     * SOS, une absence ou une erreur n'effacent rien.
     */
    fun failuresAfterRead(persisted: Map<String, Long>, readId: String, read: SosDelivery.Read): Map<String, Long> =
        if (read is SosDelivery.Read.Ok) persisted - readId else persisted

    /**
     * Vue de départ quand l'écran (re)commence le suivi de [sosId] (rotation, thème,
     * retour à l'écran) : un conseil d'appel déjà affiché pour CE SOS ([advisedId])
     * reste affiché, sous sa forme générale ; null sinon.
     */
    fun restoredView(sosId: String, advisedId: String?): SosDelivery.View? =
        if (advisedId == sosId) SosDelivery.View(SosDelivery.Stage.UNCONFIRMED, SosDelivery.Advice.NOT_CONFIRMED) else null

    /**
     * SOS dont le conseil d'appel est affiché, après la vue [view] de [sosId]. Le
     * conseil ne s'arrête qu'avec la vue (un parent a vu ou répondu, SOS clos).
     */
    fun advisedAfter(sosId: String, view: SosDelivery.View, advisedId: String?): String? = when {
        view.adviseCall -> sosId
        advisedId == sosId -> null
        else -> advisedId
    }

    /** Texte « cet appareil ne peut pas téléphoner » à afficher sous les boutons d'appel. */
    enum class NoPhone {
        NONE,
        /** Appareil sans téléphonie (tablette Wi-Fi) : prévenu d'emblée, avant tout appui. */
        MAYBE,
        /** L'appui sur un bouton d'appel n'a rien pu ouvrir. */
        CANNOT,
    }

    fun noPhone(hasTelephony: Boolean, dialFailed: Boolean): NoPhone = when {
        dialFailed -> NoPhone.CANNOT
        !hasTelephony -> NoPhone.MAYBE
        else -> NoPhone.NONE
    }
}
