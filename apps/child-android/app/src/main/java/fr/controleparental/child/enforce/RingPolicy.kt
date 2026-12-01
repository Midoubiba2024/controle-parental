package fr.controleparental.child.enforce

/**
 * LOT 13d — « Faire sonner » : décisions PURES.
 *
 * La sonnerie passe par le flux ALARME (elle s'entend en mode silencieux ou
 * vibreur), dure au plus [MAX_MS] et l'enfant peut l'arrêter depuis une
 * notification. Seule limite : le mode « Ne pas déranger — silence total »
 * coupe aussi les alarmes ; on le dit alors au parent au lieu de prétendre
 * avoir sonné.
 */
object RingPolicy {

    const val MAX_MS = 60_000L

    /** Valeurs de NotificationManager.getCurrentInterruptionFilter(). */
    const val FILTER_ALL = 1
    const val FILTER_PRIORITY = 2
    const val FILTER_NONE = 3
    const val FILTER_ALARMS = 4

    /** « Silence total » : même le flux alarme est coupé. */
    fun blockedByDoNotDisturb(interruptionFilter: Int): Boolean = interruptionFilter == FILTER_NONE

    /**
     * Lecture en boucle seulement si le service de supervision tient le processus
     * en vie (l'arrêt au bout de [MAX_MS] est alors garanti). Sinon (commande
     * relevée par la tâche de fond), une seule lecture du son : bornée par nature.
     */
    fun loop(serviceForeground: Boolean): Boolean = serviceForeground

    /** Code de résultat renvoyé au parent. */
    fun resultCode(blockedByDnd: Boolean, started: Boolean): String = when {
        blockedByDnd -> CommandPolicy.RING_BLOCKED_DND
        started -> CommandPolicy.RINGING
        else -> CommandPolicy.RING_FAILED
    }
}
