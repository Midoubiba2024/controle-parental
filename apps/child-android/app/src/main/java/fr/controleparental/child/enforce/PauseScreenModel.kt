package fr.controleparental.child.enforce

/**
 * LOT 13a — Contenu de l'écran de pause (pur, testable) : ce que l'enfant lit et
 * les boutons qui lui sont proposés. Règle d'honnêteté : un bouton n'apparaît que
 * si l'appui a un effet réel.
 *
 *  - [reason] : motif affiché en clair ;
 *  - [appLabel] : nom de l'appli recouverte (null si inconnu) ;
 *  - [untilMinuteOfDay] : fin du créneau pour un horaire (« Ça reprend à 07:00 »),
 *    null si l'appli restera en pause pour un autre motif à ce moment-là ;
 *  - [limitMinutes] : plafond du jour pour une limite (« Limite d'aujourd'hui : 1 h ») ;
 *  - [request] : demande proposable pour ce motif, [requestState] : où elle en est ;
 *  - [graceMinutes] : bouton « Encore X minutes » (null = pas de prolongation).
 * Le bouton d'appel d'urgence et le retour à l'accueil sont TOUJOURS présents.
 */
data class PauseScreenModel(
    val pkg: String,
    val reason: BlockReason,
    val appLabel: String?,
    val untilMinuteOfDay: Int?,
    val limitMinutes: Int?,
    val request: RequestAction?,
    val requestState: RequestState,
    val graceMinutes: Int?,
    val pauseEndMinute: Int? = null,
    val young: Boolean = false,
) {
    val timeFinished: Boolean get() = reason == BlockReason.LIMIT_APP ||
        reason == BlockReason.LIMIT_CATEGORY || reason == BlockReason.LIMIT_GLOBAL

    /** Le bouton de demande n'est cliquable que s'il n'y a pas déjà une demande parlante. */
    val canRequest: Boolean get() = request != null && requestState == RequestState.NONE

    companion object {
        fun of(pkg: String, appLabel: String?, decision: Decision, ledger: RequestLedger, now: Long): PauseScreenModel? {
            if (!decision.blocked) return null
            val request = RequestAction.forReason(decision.reason)
            return PauseScreenModel(
                pkg = pkg,
                reason = decision.reason,
                appLabel = appLabel,
                untilMinuteOfDay = decision.untilMinuteOfDay,
                limitMinutes = decision.limitMinutes,
                request = request,
                requestState = request?.let { ledger.state(it, pkg, now) } ?: RequestState.NONE,
                graceMinutes = decision.graceMinutes,
                pauseEndMinute = decision.pauseEndMinute,
            )
        }
    }
}

/**
 * Avertissement VISIBLE avant une échéance (délai de grâce, V6) : un premier à
 * 5 minutes, puis un dernier à 1 minute. [reason] = ce qui va mettre l'appli en
 * pause.
 *
 *  - [minutes] : SEUIL franchi (5 ou 1) — sert à [key] et à [rearmed], jamais au texte ;
 *  - [shownMinutes] : minutes à afficher, ARRONDIES AU-DESSUS (2 min 30 → 3),
 *    bornées à [1, minutes] ;
 *  - [startMinuteOfDay] : pour un horaire, minute locale (0..1439) où il
 *    commence (« à 20:30 ») — l'écart en minutes n'est connu qu'à la minute près.
 */
data class UpcomingWarning(
    val reason: BlockReason,
    val minutes: Int,
    val shownMinutes: Int,
    val startMinuteOfDay: Int? = null,
) {

    companion object {
        /** Seuils d'avertissement (minutes restantes), du plus large au plus proche. */
        val THRESHOLDS = listOf(5, 1)

        /**
         * Avertissement dû pour cette décision, ou null. [alreadyWarned] contient
         * les clés déjà notifiées aujourd'hui ([key]) : chaque seuil ne prévient
         * qu'une fois par motif et par appli.
         */
        fun due(pkg: String, decision: Decision, alreadyWarned: Set<String>): UpcomingWarning? {
            if (decision.blocked || decision.inGrace) return null
            val candidates = ArrayList<UpcomingWarning>(2)
            val remaining = decision.remainingMs
            val reason = decision.remainingReason
            if (remaining != null && reason != null && remaining > 0) {
                // Seuil le plus proche atteint (≤ 5 min, puis ≤ 1 min) ; on affiche le temps réel.
                THRESHOLDS.lastOrNull { remaining <= it * 60_000L }?.let { t ->
                    val shown = ((remaining + 59_999L) / 60_000L).toInt()
                    candidates += UpcomingWarning(reason, t, shown.coerceIn(1, t))
                }
            }
            val inMin = decision.scheduleInMinutes
            val sched = decision.scheduleReason
            if (inMin != null && sched != null) {
                THRESHOLDS.lastOrNull { inMin <= it }?.let { t ->
                    candidates += UpcomingWarning(sched, t, inMin.coerceIn(1, t), decision.scheduleStartMinuteOfDay)
                }
            }
            return candidates.sortedBy { it.minutes }.firstOrNull { it.key(pkg) !in alreadyWarned }
        }
    }

    /**
     * Réarmement : une clé déjà notifiée redevient notifiable quand l'échéance
     * s'est éloignée (bonus accordé, créneau passé) — sinon, après « 15 minutes de
     * plus », l'enfant ne serait plus prévenu.
     */
    fun rearmed(pkg: String, decision: Decision): Boolean {
        if (decision.blocked) return false
        val isSchedule = reason != BlockReason.LIMIT_APP && reason != BlockReason.LIMIT_CATEGORY &&
            reason != BlockReason.LIMIT_GLOBAL
        if (isSchedule) return decision.scheduleInMinutes == null
        if (decision.inGrace || decision.remainingReason != reason) return false
        val remaining = decision.remainingMs ?: return false
        return remaining > (minutes + 1) * 60_000L
    }

    /** Une limite du jour ou un horaire concernent toutes les applis : clé sans paquet. */
    fun key(pkg: String): String = when (reason) {
        BlockReason.LIMIT_APP, BlockReason.LIMIT_CATEGORY -> "$reason|$minutes|$pkg"
        else -> "$reason|$minutes"
    }
}
