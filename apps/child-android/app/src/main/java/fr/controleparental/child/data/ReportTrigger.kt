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

        companion object {
            fun fromWire(w: String?): Reason? = values().firstOrNull { it.wire == w }
        }
    }

    /** Entre deux envois sur événement (autorisations qui changent coup sur coup). */
    const val EVENT_MIN_GAP_MS = 10_000L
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
    fun decide(reason: Reason, now: Long, lastSuccess: Long?, lastAttempt: Long?): Decision {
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
