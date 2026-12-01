package fr.controleparental.child.location

import kotlin.math.abs

/**
 * LOT 14 — Décisions PURES du suivi d'un SOS par la boucle du service
 * ([LocationCoordinator]) et par l'écran « Mes données » : lecture du SOS
 * précédent, fin du suivi, signal « Aide en route affichée », processeur gardé
 * éveillé, mémoire locale du suivi ([SosFollowStore]).
 *
 * Aucune dépendance Android : testées en JVM (SosFollowTest). Durées en temps
 * ÉCOULÉ (monotone, [BootClock]) sauf la mémoire locale, qui survit aux
 * redémarrages et compte donc en heure murale, bornée dans les deux sens.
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

    /**
     * Une confirmation « Aide en route affichée » restée à envoyer (hors ligne) ne
     * garde le processeur éveillé que ce temps après avoir été vue ; elle reste
     * mémorisée (et réessayée quand le processeur tourne) jusqu'à FOLLOW_MAX_MS.
     */
    const val ACK_AWAKE_MAX_MS = 5 * 60_000L

    /** Action de l'ouverture de l'app par la notification « Aide en route » ([tappedHelp]). */
    const val HELP_TAPPED_ACTION = "fr.controleparental.child.action.SOS_HELP_TAPPED"

    /** Extra : id du SOS de la notification touchée. */
    const val EXTRA_SOS_ID = "fr.controleparental.child.extra.SOS_ID"

    /** Signal « Aide en route affichée » d'une notification : que faire maintenant ? */
    enum class AckStep {
        /** L'enfant a pu la voir : le signaler au serveur. */
        SEND,
        /** Rien ne peut être vu maintenant (écran éteint, appel, verrouillé…), ou état inconnu : attendre. */
        WAIT,
        /** Notification disparue (balayée, touchée) sans avoir été visible : ne rien signaler par ce chemin. */
        DROP,
    }

    /**
     * P3 — L'enfant peut-il VOIR une notification en ce moment ? Tout doit être
     * établi ; un état inconnu vaut « non » :
     *  - écran PRINCIPAL réellement allumé (Display.STATE_ON) — pas seulement
     *    « interactif » : pendant un appel, le capteur de proximité éteint l'écran
     *    sans le rendre non interactif ;
     *  - aucun appel, sonnerie ni communication en cours (l'écran d'appel couvre tout) ;
     *  - écran DÉVERROUILLÉ (une notification peut être masquée sur l'écran verrouillé) ;
     *  - pas d'économiseur d'écran ;
     *  - pas de « Ne pas déranger » (il peut masquer les notifications).
     */
    fun childCanSee(
        displayOn: Boolean?,
        inCall: Boolean?,
        keyguardLocked: Boolean?,
        dreaming: Boolean,
        doNotDisturb: Boolean?,
    ): Boolean = displayOn == true && inCall == false && keyguardLocked == false && !dreaming && doNotDisturb == false

    /**
     * La carte SOS de l'écran « Mes données », au premier plan, est-elle vraiment
     * lisible ? L'écran réellement allumé et aucun appel en cours : une activité
     * peut rester « au premier plan » pendant qu'un appel éteint l'écran (proximité).
     */
    fun cardCanBeSeen(displayOn: Boolean?, inCall: Boolean?): Boolean = displayOn == true && inCall == false

    /**
     * P3 — « Aide en route » n'est signalée au serveur (`sos_ack_shown`) que si
     * l'enfant a pu la voir : notification affichée PENDANT qu'il peut la voir
     * ([childCanSee]). Sinon en attente, confirmée dès qu'il le peut si la
     * notification est toujours là ; disparue entre-temps : jamais par ce chemin.
     * @param notificationShowing la notification de CE SOS est-elle affichée ? null = inconnu ;
     * @param sincePostedMs temps depuis qu'elle a été postée (négatif : horloge reculée).
     */
    fun notificationAck(childCanSee: Boolean, notificationShowing: Boolean?, sincePostedMs: Long): AckStep =
        when {
            notificationShowing == null -> AckStep.WAIT
            !notificationShowing -> if (sincePostedMs >= POST_SETTLE_MS) AckStep.DROP else AckStep.WAIT
            childCanSee -> AckStep.SEND
            else -> AckStep.WAIT
        }

    /**
     * L'app a-t-elle été ouverte en TOUCHANT la notification « Aide en route » ?
     * Alors l'écran était allumé et déverrouillé, et l'enfant l'a vue : id de ce SOS.
     * Une réouverture depuis les applis récentes ([launchedFromHistory]) ne compte pas.
     */
    fun tappedHelp(action: String?, launchedFromHistory: Boolean, sosId: String?): String? =
        if (action == HELP_TAPPED_ACTION && !launchedFromHistory) sosId?.takeIf { it.isNotBlank() } else null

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
     * local du SOS ([localAge]) s'il est connu, sinon durée du suivi dans ce
     * processus. Jamais de relecture sans fin.
     */
    fun stopAfterReadError(localAgeMs: Long?, followingForMs: Long): Boolean =
        maxOf(localAgeMs ?: 0L, followingForMs) > SosDelivery.FOLLOW_MAX_MS

    /**
     * Âge d'un SOS mesuré en temps écoulé, s'il a été déclenché DANS CE DÉMARRAGE :
     * même compteur de démarrages, connu (-1 = illisible), et instant de départ pas
     * dans le futur (le temps écoulé repart de zéro à chaque démarrage). null sinon.
     */
    fun sameBootAge(localBoot: Int, currentBoot: Int, startedElapsedMs: Long, nowElapsedMs: Long): Long? =
        if (currentBoot != -1 && localBoot == currentBoot && nowElapsedMs >= startedElapsedMs) {
            nowElapsedMs - startedElapsedMs
        } else {
            null
        }

    /**
     * Âge local d'un SOS : temps écoulé s'il a été déclenché dans ce démarrage
     * ([sameBootAgeMs]) ; sinon heure murale mémorisée au déclenchement
     * ([startWallMs], borne de repli après un redémarrage) ; null si inconnu ou si
     * l'horloge a reculé depuis.
     */
    fun localAge(sameBootAgeMs: Long?, nowWallMs: Long, startWallMs: Long?): Long? =
        sameBootAgeMs ?: startWallMs?.let { nowWallMs - it }?.takeIf { it >= 0 }

    /**
     * P4 — Un SOS suivi hors de sa fenêtre justifie-t-il le wake lock ? Seulement si
     * son âge est mesuré dans ce démarrage, ou si une lecture réussie DANS CE
     * PROCESSUS a confirmé qu'il est encore suivi. Jamais pour un SOS d'avant un
     * redémarrage que personne n'a pu relire (ancien SOS, pas de réseau) : il reste
     * relu quand le processeur tourne, sans le garder éveillé.
     */
    fun followKeepsAwake(sameBootAge: Boolean, confirmedByRead: Boolean): Boolean = sameBootAge || confirmedByRead

    /**
     * P4 — Un SOS de la fenêtre de diffusion justifie-t-il le wake lock ? Pas s'il a
     * été lu clos ou inconnu du serveur (jamais créé) : `ABSENT` ([SosDelivery.rowState]).
     * Pas encore lu, ou lecture en échec : oui (il faut pouvoir le relire).
     */
    fun liveKeepsAwake(lastRowState: SosChoice.RowState?): Boolean = lastRowState != SosChoice.RowState.ABSENT

    /** P4 — Une confirmation à envoyer, vue à [seenAtWallMs], garde le processeur éveillé [ACK_AWAKE_MAX_MS] au plus. */
    fun ackKeepsAwake(nowWallMs: Long, seenAtWallMs: Long): Boolean = (nowWallMs - seenAtWallMs) in 0..ACK_AWAKE_MAX_MS

    /**
     * P4 — Garder le processeur éveillé (wake lock partiel, borné) ?
     *  - diffusion d'un SOS non clos (fenêtre de 15 min, [liveKeepsAwake]) ;
     *  - suivi d'un SOS hors fenêtre ([followKeepsAwake]), s'il peut encore être
     *    annoncé à l'enfant (notifications autorisées) ;
     *  - un signal « Aide en route affichée » récent reste à envoyer ([ackKeepsAwake]).
     * Une notification qui attend que l'enfant puisse la voir n'en a pas besoin :
     * allumer l'écran réveille le processeur.
     */
    fun keepAwake(liveOpen: Boolean, followPending: Boolean, notificationsAllowed: Boolean, ackToSend: Boolean): Boolean =
        liveOpen || (followPending && notificationsAllowed) || ackToSend

    /** Faut-il (re)prendre le wake lock maintenant ? Pas tenu, ou échéance de renouvellement atteinte. */
    fun renewWakeLock(held: Boolean, nowMs: Long, renewAtMs: Long): Boolean = !held || nowMs >= renewAtMs

    // --- Mémoire locale du suivi (SosFollowStore) -----------------------------

    /**
     * Une entrée mémorisée à [atWallMs] (heure murale) vaut-elle encore ? À
     * FOLLOW_MAX_MS au plus de maintenant, dans un sens comme dans l'autre (heure
     * du téléphone changée) : rien n'est gardé sans limite.
     */
    fun persistedValid(nowWallMs: Long, atWallMs: Long): Boolean =
        abs(nowWallMs - atWallMs) <= SosDelivery.FOLLOW_MAX_MS

    /** Entrées valables d'une section, et clés à effacer (expirées ou illisibles). */
    data class Section(val valid: Map<String, Long>, val expiredKeys: List<String>)

    /**
     * Lit la section `<prefix><id> → instant` d'une mémoire clé/valeur (contenu de
     * SharedPreferences) : les autres sections sont ignorées.
     */
    fun readSection(all: Map<String, *>, prefix: String, nowWallMs: Long): Section {
        val valid = LinkedHashMap<String, Long>()
        val expired = ArrayList<String>()
        for ((key, value) in all) {
            if (!key.startsWith(prefix)) continue
            val id = key.substring(prefix.length)
            val at = value as? Long
            if (id.isEmpty() || at == null || !persistedValid(nowWallMs, at)) expired += key else valid[id] = at
        }
        return Section(valid, expired)
    }
}
