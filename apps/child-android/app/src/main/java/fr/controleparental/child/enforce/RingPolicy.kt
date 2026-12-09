package fr.controleparental.child.enforce

/**
 * LOT 13d — « Faire sonner » : décisions PURES (RingController les applique).
 *
 * La sonnerie passe par le flux ALARME (elle s'entend en mode silencieux ou
 * vibreur), dure au plus [MAX_MS] et l'enfant peut l'arrêter depuis une
 * notification. Elle n'a PAS lieu, et le parent sait pourquoi :
 *   * pendant un appel, 112 compris ([callInProgress]) → `ring_in_call` ;
 *   * quand le service de supervision n'est pas au premier plan (commande relevée
 *     par la tâche de fond) → `ring_supervision_stopped`. Pas de son depuis un
 *     Worker : Android 15 refuse le focus audio aux apps en arrière-plan, et rien
 *     ne garantirait l'arrêt au bout d'une minute ;
 *   * quand « Ne pas déranger » coupe les alarmes (silence total, ou
 *     « prioritaires » sans les alarmes) → `ring_blocked_dnd`. On ne modifie
 *     JAMAIS le réglage « Ne pas déranger ».
 */
object RingPolicy {

    const val MAX_MS = 60_000L

    /** Valeurs de NotificationManager.getCurrentInterruptionFilter(). */
    const val FILTER_ALL = 1
    const val FILTER_PRIORITY = 2
    const val FILTER_NONE = 3
    const val FILTER_ALARMS = 4

    /** NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS (Android 9+). */
    const val PRIORITY_CATEGORY_ALARMS = 1 shl 5

    /** Valeurs de AudioManager.getMode() (constantes recopiées : aucune API récente appelée). */
    const val MODE_NORMAL = 0
    const val MODE_RINGTONE = 1
    const val MODE_IN_CALL = 2
    const val MODE_IN_COMMUNICATION = 3
    const val MODE_CALL_SCREENING = 4
    const val MODE_CALL_REDIRECT = 5
    const val MODE_COMMUNICATION_REDIRECT = 6

    /** Types de RingtoneManager, essayés dans l'ordre de [SOURCE_ORDER]. */
    const val SOURCE_RINGTONE = 1
    const val SOURCE_NOTIFICATION = 2
    const val SOURCE_ALARM = 4

    /**
     * Sons par défaut essayés, chacun avec un lecteur NEUF. On passe toujours par
     * l'URI « par défaut » (content://settings/…) : Android lit alors sa copie en
     * cache du son choisi. Une alarme PERSONNELLE (content://media/…) n'est pas
     * lisible par l'app sans READ_MEDIA_AUDIO : elle ne doit pas faire échouer la
     * sonnerie, on passe au son suivant.
     */
    val SOURCE_ORDER = listOf(SOURCE_ALARM, SOURCE_RINGTONE, SOURCE_NOTIFICATION)

    /** Vibration FINIE : aucune répétition, motif d'une minute au plus. */
    const val VIBRATION_REPEAT = -1
    private const val VIBRATE_ON_MS = 600L
    private const val VIBRATE_OFF_MS = 400L

    /**
     * Un appel est-il en cours (téléphone, 112 compris, appel entrant, filtrage, ou
     * appel VoIP) ? Le téléphone ne sonne jamais par-dessus.
     */
    fun callInProgress(audioMode: Int): Boolean = audioMode in CALL_MODES

    private val CALL_MODES = setOf(
        MODE_RINGTONE, MODE_IN_CALL, MODE_IN_COMMUNICATION,
        MODE_CALL_SCREENING, MODE_CALL_REDIRECT, MODE_COMMUNICATION_REDIRECT,
    )

    /**
     * « Ne pas déranger » coupe-t-il le flux alarme ? Silence total : oui.
     * « Prioritaires » : oui si les alarmes n'en font pas partie
     * ([priorityCategories] = NotificationManager.Policy.priorityCategories ; null
     * avant Android 9 — où les alarmes passaient toujours — ou si illisible : on essaie).
     * « Alarmes seulement » : non.
     */
    fun blockedByDoNotDisturb(interruptionFilter: Int, priorityCategories: Int?): Boolean = when (interruptionFilter) {
        FILTER_NONE -> true
        FILTER_PRIORITY -> priorityCategories != null && (priorityCategories and PRIORITY_CATEGORY_ALARMS) == 0
        else -> false
    }

    /**
     * Raison de NE PAS sonner (code rapporté au parent), ou null pour essayer.
     * L'appel en cours passe avant tout : rien ne doit toucher un appel au 112.
     * [emergencyBusy] : composeur ou écran d'appel au premier plan, ou retenue « urgence »
     * active (AttentionCoordinator.emergencyBusy).
     */
    fun refusal(
        audioMode: Int,
        serviceForeground: Boolean,
        interruptionFilter: Int,
        priorityCategories: Int?,
        emergencyBusy: Boolean = false,
    ): String? = when {
        // LOT 19 : composeur / écran d'appel au premier plan, ou retenue de 2 minutes après
        // le 112 : même code que l'appel en cours (rien ne révèle « composeur » ni « 112 »).
        emergencyBusy || callInProgress(audioMode) -> CommandPolicy.RING_IN_CALL
        !serviceForeground -> CommandPolicy.RING_SUPERVISION_STOPPED
        blockedByDoNotDisturb(interruptionFilter, priorityCategories) -> CommandPolicy.RING_BLOCKED_DND
        else -> null
    }

    /** Flux alarme toujours muet APRÈS le réglage du volume : « Ne pas déranger » le coupe. */
    fun afterVolumeSet(alarmStreamMuted: Boolean): String? =
        if (alarmStreamMuted) CommandPolicy.RING_BLOCKED_DND else null

    /**
     * Première source de [sources] que [tryPlay] arrive à jouer (une exception vaut
     * échec), ou null quand TOUTES ont échoué.
     */
    fun firstPlayable(sources: List<Int>, tryPlay: (Int) -> Boolean): Int? =
        sources.firstOrNull { runCatching { tryPlay(it) }.getOrDefault(false) }

    /** Motif de vibration (attente, vibre, pause, vibre…) d'une durée totale ≤ [maxMs]. */
    fun vibrationPattern(maxMs: Long = MAX_MS): LongArray {
        val out = mutableListOf(0L)
        var total = 0L
        while (total + VIBRATE_ON_MS <= maxMs) {
            out += VIBRATE_ON_MS
            total += VIBRATE_ON_MS
            if (total + VIBRATE_OFF_MS + VIBRATE_ON_MS > maxMs) break
            out += VIBRATE_OFF_MS
            total += VIBRATE_OFF_MS
        }
        return out.toLongArray()
    }

    /**
     * Volume d'alarme mémorisé avant une sonnerie interrompue (processus tué) :
     * le rétablir au prochain démarrage du service, mais seulement s'il est
     * encore au maximum posé par la sonnerie. Si l'enfant l'a changé depuis, on
     * garde son réglage.
     */
    fun shouldRestoreSavedVolume(saved: Int?, current: Int, max: Int): Boolean =
        saved != null && saved != current && current == max

    /** Code de résultat d'une sonnerie tentée. */
    fun resultCode(started: Boolean): String =
        if (started) CommandPolicy.RINGING else CommandPolicy.RING_FAILED
}
