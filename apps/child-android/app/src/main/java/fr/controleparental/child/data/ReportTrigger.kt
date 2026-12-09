package fr.controleparental.child.data

/**
 * LOT 17 (#40, #37) — Envois IMMÉDIATS du relevé sur événement (règles pures,
 * testées sans Android).
 *
 * Un événement (autorisation accordée ou retirée, démarrage, retour du réseau,
 * fin de l'appairage, ouverture de l'appli, « Actualiser maintenant ») demande un
 * relevé COMPLET tout de suite — usage compris : quand l'accès à l'utilisation
 * vient d'être accordé, le parent voit aussitôt le temps d'écran, pas seulement
 * l'autorisation. Bornes : jamais deux envois sur événement à moins de
 * [EVENT_MIN_GAP_MS] (l'événement attend alors, il n'est pas perdu) ; ouverture
 * de l'appli et retour du réseau : seulement si le dernier relevé réussi est
 * ancien.
 *
 * Rien ici ne lève l'invariant de transparence : sans notification de supervision
 * visible, le relevé n'a pas lieu (ReportRunner) ; seul l'état des protections
 * (ligne réduite) part pour les événements qui le demandent.
 */
object ReportTrigger {

    /** Pourquoi un relevé est demandé. [priority] : la plus haute l'emporte quand deux se suivent. */
    enum class Reason(val wire: String, val priority: Int, val sendsProtectionsWhenHidden: Boolean) {
        /** Fréquence choisie par le parent (service) ou filet de secours (tâche horaire). */
        CADENCE("cadence", 0, false),
        FALLBACK("fallback", 0, false),
        APP_OPENED("app_opened", 1, false),
        NETWORK_BACK("network_back", 2, false),
        START("start", 3, true),
        PAIRED("paired", 4, true),
        PERMISSION_CHANGED("permission_changed", 5, true),
        USAGE_ACCESS_GRANTED("usage_access_granted", 6, true),
        REFRESH_COMMAND("refresh_command", 7, true);

        /** Envoi sur événement (compté dans les plafonds par [EVENT_WINDOW_MS]). */
        val isEvent: Boolean get() = this != CADENCE && this != FALLBACK && this != REFRESH_COMMAND

        /**
         * Plafond propre à cet événement par [EVENT_WINDOW_MS] (null = aucun) :
         *  - démarrage, appairage : rares par nature, jamais retenus ;
         *  - accès au temps d'écran accordé (cœur du #40) : son PROPRE plafond
         *    ([USAGE_GRANT_BUDGET]) — d'autres événements (autorisations qui changent,
         *    réouvertures) ne le retardent jamais ;
         *  - autres événements : [EVENT_BUDGET] ensemble.
         */
        val budget: Int? get() = when (this) {
            START, PAIRED, CADENCE, FALLBACK, REFRESH_COMMAND -> null
            USAGE_ACCESS_GRANTED -> USAGE_GRANT_BUDGET
            else -> EVENT_BUDGET
        }

        /** Ces deux événements partagent-ils le même compteur de plafond ? */
        fun sharesBudgetWith(other: Reason): Boolean =
            budget != null && other.budget != null && ((this == USAGE_ACCESS_GRANTED) == (other == USAGE_ACCESS_GRANTED))

        /** La ligne d'état est-elle ajoutée même inchangée (StatusDedup) ? Oui pour tout sauf la cadence. */
        val forcesStatusRow: Boolean get() = this != CADENCE && this != FALLBACK

        companion object {
            fun fromWire(w: String?): Reason? = values().firstOrNull { it.wire == w }
        }
    }

    /** Entre deux envois sur événement (autorisations qui changent coup sur coup). */
    const val EVENT_MIN_GAP_MS = 10_000L
    /**
     * Revue N4 — plafond des envois sur événement : au plus [EVENT_BUDGET] par
     * [EVENT_WINDOW_MS] ; au-delà, l'événement attend (les suivants sont regroupés
     * avec lui, [merge]) jusqu'à ce que la fenêtre se libère.
     */
    const val EVENT_BUDGET = 6
    /** Accès au temps d'écran accordé : au plus 2 relevés immédiats par fenêtre (bascule répétée). */
    const val USAGE_GRANT_BUDGET = 2
    const val EVENT_WINDOW_MS = 10 * 60_000L

    /** Ouverture de l'appli : relevé si le dernier réussi a plus de 2 min. */
    const val APP_OPEN_MIN_AGE_MS = 120_000L
    /** Retour du réseau : relevé si le dernier réussi a plus d'une minute (ou a échoué). */
    const val NETWORK_BACK_MIN_AGE_MS = 60_000L
    /** « Actualiser maintenant » juste après un relevé réussi : on le réutilise. */
    const val REFRESH_REUSE_MS = 10_000L

    enum class Decision { RUN, DEFER, SKIP, REUSE }

    /**
     * Que faire d'une demande d'envoi immédiat ? Horloge monotone ; null = jamais.
     * @param lastSuccess dernier relevé complet réussi
     * @param lastAttempt dernière tentative (réussie ou non)
     */
    fun decide(reason: Reason, now: Long, lastSuccess: Long?, lastAttempt: Long?, eventsInWindow: Int = 0): Decision {
        val decision = decideIgnoringBudget(reason, now, lastSuccess, lastAttempt)
        val budget = reason.budget ?: return decision
        return if (decision == Decision.RUN && eventsInWindow >= budget) Decision.DEFER else decision
    }

    /** Envois sur événement encore dans la fenêtre du plafond (horloge monotone). */
    fun eventsInWindow(eventRuns: List<Long>, now: Long): Int = eventRuns.count { now - it in 0 until EVENT_WINDOW_MS }

    /** Envois récents qui comptent dans le plafond de [reason] (même compteur). */
    fun eventsInWindow(eventRuns: List<Pair<Reason, Long>>, reason: Reason, now: Long): Int =
        eventsInWindow(eventRuns.filter { it.first.sharesBudgetWith(reason) }.map { it.second }, now)

    private fun decideIgnoringBudget(reason: Reason, now: Long, lastSuccess: Long?, lastAttempt: Long?): Decision {
        val sinceSuccess = lastSuccess?.let { now - it }
        val sinceAttempt = lastAttempt?.let { now - it }
        val lastFailed = lastAttempt != null && (lastSuccess == null || lastSuccess < lastAttempt)
        return when (reason) {
            Reason.REFRESH_COMMAND ->
                if (sinceSuccess != null && sinceSuccess in 0 until REFRESH_REUSE_MS) Decision.REUSE else Decision.RUN
            Reason.APP_OPENED ->
                if (sinceSuccess == null || sinceSuccess >= APP_OPEN_MIN_AGE_MS || sinceSuccess < 0) gap(sinceAttempt) else Decision.SKIP
            Reason.NETWORK_BACK ->
                if (lastFailed || sinceSuccess == null || sinceSuccess >= NETWORK_BACK_MIN_AGE_MS || sinceSuccess < 0) gap(sinceAttempt)
                else Decision.SKIP
            Reason.START, Reason.PAIRED, Reason.PERMISSION_CHANGED, Reason.USAGE_ACCESS_GRANTED -> gap(sinceAttempt)
            Reason.CADENCE, Reason.FALLBACK -> Decision.RUN
        }
    }

    /** Un événement trop rapproché du précédent envoi attend (il n'est jamais perdu). */
    private fun gap(sinceAttempt: Long?): Decision =
        if (sinceAttempt != null && sinceAttempt in 0 until EVENT_MIN_GAP_MS) Decision.DEFER else Decision.RUN

    /** Deux demandes en attente : la plus prioritaire est gardée. */
    fun merge(current: Reason?, incoming: Reason): Reason =
        if (current == null || incoming.priority >= current.priority) incoming else current

    /**
     * Changement d'une autorisation entre deux lectures (boucle locale du service,
     * ~3 s). null = rien de nouveau (ou première lecture : le démarrage envoie déjà
     * un relevé). L'état du service ([StatusRows.Protections.supervisionState]) est
     * ignoré : il a son propre signal (SupervisionWatchdog).
     */
    fun permissionChange(previous: StatusRows.Protections?, current: StatusRows.Protections): Reason? {
        if (previous == null) return null
        val a = previous.copy(supervisionState = null)
        val b = current.copy(supervisionState = null)
        if (a == b) return null
        return if (b.usageAccess == true && a.usageAccess != true) Reason.USAGE_ACCESS_GRANTED else Reason.PERMISSION_CHANGED
    }
}
