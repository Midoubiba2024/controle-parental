package fr.controleparental.child.location

/**
 * LOT 14 — Décisions PURES du suivi d'un SOS par la boucle du service
 * ([LocationCoordinator]) : lecture du SOS précédent, fin du suivi, signal
 * « Aide en route affichée », processeur gardé éveillé.
 *
 * Aucune dépendance Android : testées en JVM (SosFollowTest). Durées en temps
 * ÉCOULÉ (monotone, [BootClock]), jamais l'horloge murale.
 */
object SosFollow {

    /**
     * Une notification vient d'être postée : le système l'ajoute à la liste des
     * notifications affichées de façon asynchrone. Avant ce délai, son absence de
     * la liste ne prouve pas qu'elle a été balayée.
     */
    const val POST_SETTLE_MS = 2_000L

    /** Durée d'un wake lock du suivi : relâché par le système au plus tard après ce délai. */
    const val WAKE_LOCK_TIMEOUT_MS = 20 * 60_000L

    /** Rythme de renouvellement du wake lock tant que le suivi continue (bien avant l'échéance). */
    const val WAKE_LOCK_RENEW_MS = 5 * 60_000L

    /** Signal « Aide en route affichée » d'une notification : que faire maintenant ? */
    enum class AckStep {
        /** L'enfant a pu la voir (écran allumé, notification affichée) : le signaler au serveur. */
        SEND,
        /** Écran éteint, ou état inconnu : attendre. */
        WAIT,
        /** Notification disparue (balayée) sans avoir été affichée écran allumé : ne rien signaler. */
        DROP,
    }

    /**
     * P3 — « Aide en route » n'est signalée au serveur (`sos_ack_shown`) que si
     * l'enfant a pu la voir : notification affichée PENDANT que l'écran est allumé
     * (PowerManager.isInteractive). Écran éteint (téléphone en poche) : en attente,
     * confirmée dès que l'écran se rallume si la notification est toujours là ;
     * disparue entre-temps : jamais confirmée par ce chemin.
     * @param notificationShowing la notification de CE SOS est-elle affichée ? null = inconnu ;
     * @param sincePostedMs temps écoulé depuis qu'elle a été postée.
     */
    fun notificationAck(screenInteractive: Boolean, notificationShowing: Boolean?, sincePostedMs: Long): AckStep =
        when {
            notificationShowing == null -> AckStep.WAIT
            !notificationShowing -> if (sincePostedMs >= POST_SETTLE_MS) AckStep.DROP else AckStep.WAIT
            screenInteractive -> AckStep.SEND
            else -> AckStep.WAIT
        }

    /**
     * P10 — Lire l'état du SOS PRÉCÉDENT (encore dans sa fenêtre de diffusion) à ce
     * passage ?
     *  - SOS courant absent du serveur : oui (le précédent prend le relais de la
     *    diffusion, [SosChoice]) ;
     *  - SOS courant présent : tant qu'il reste à annoncer à l'enfant quelque chose
     *    sur le précédent ([previousSettled] faux) — un parent qui répond « Aide en
     *    route » au PREMIER SOS doit l'atteindre ;
     *  - lecture du courant en échec à ce passage : non (réseau ; réessayé au
     *    passage suivant, un seul appel en attente par passage).
     */
    fun readPrevious(currentState: SosChoice.RowState, previousSettled: Boolean): Boolean = when (currentState) {
        SosChoice.RowState.ABSENT -> true
        SosChoice.RowState.PRESENT -> !previousSettled
        SosChoice.RowState.ERROR -> false
    }

    /**
     * P11 — Plus rien à annoncer à l'enfant pour ce SOS (fin du suivi) ? Clos ; ou
     * « Aide en route » déjà montrée (notification ou carte SOS) ou déjà confirmée
     * au serveur. Le signal « Aide en route affichée » encore dû part à part, sans
     * relire l'état.
     */
    fun settled(stage: SosDelivery.Stage, helpDisplayed: Boolean, ackShown: Boolean): Boolean = when (stage) {
        SosDelivery.Stage.RESOLVED -> true
        SosDelivery.Stage.HELP_COMING -> helpDisplayed || ackShown
        else -> false
    }

    /**
     * P11 — Après un ÉCHEC de lecture (réseau, serveur), le suivi d'un SOS hors de
     * sa fenêtre s'arrête-t-il ? Oui au-delà de [SosDelivery.FOLLOW_MAX_MS] : âge
     * local du SOS (même démarrage) s'il est connu, sinon durée du suivi dans ce
     * processus (âge inconnu après un redémarrage). Jamais de relecture sans fin.
     */
    fun stopAfterReadError(localAgeMs: Long?, followingForMs: Long): Boolean =
        maxOf(localAgeMs ?: 0L, followingForMs) > SosDelivery.FOLLOW_MAX_MS

    /**
     * P4 — Garder le processeur éveillé (wake lock partiel, borné) ?
     *  - diffusion d'un SOS non clos (fenêtre de 15 min) ;
     *  - suivi d'un SOS hors fenêtre, s'il peut encore être annoncé à l'enfant
     *    (notifications autorisées) ;
     *  - un signal « Aide en route affichée » reste à envoyer.
     * Une notification qui attend l'écran n'en a pas besoin : allumer l'écran
     * réveille le processeur.
     */
    fun keepAwake(liveOpen: Boolean, followPending: Boolean, notificationsAllowed: Boolean, ackToSend: Boolean): Boolean =
        liveOpen || (followPending && notificationsAllowed) || ackToSend

    /** Faut-il (re)prendre le wake lock maintenant ? Pas tenu, ou échéance de renouvellement atteinte. */
    fun renewWakeLock(held: Boolean, nowMs: Long, renewAtMs: Long): Boolean = !held || nowMs >= renewAtMs
}
