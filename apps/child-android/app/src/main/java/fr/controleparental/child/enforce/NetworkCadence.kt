package fr.controleparental.child.enforce

/**
 * LOT 13a (K4) — Ordonnancement de la boucle du service (pur, testable).
 *
 * La boucle LOCALE évalue l'écran de pause à CHAQUE passage (~1 s), sans jamais
 * attendre le réseau : le travail réseau est lancé dans une coroutine à part, au
 * plus une à la fois ([plan]), et ses cadences sont calculées à partir de
 * l'horloge monotone ([due]).
 *
 * LOT 17 — le RELEVÉ (usage, inventaire, appels — métadonnées —, état de
 * l'appareil) suit la fréquence choisie par le parent (1 à 240 min, [reportDue]),
 * dans sa PROPRE coroutine : il ne retarde jamais le cycle des commandes (~15 s,
 * [COMMANDS_MS]), ni la localisation (SOS en direct ~12 s), dont les cadences ne
 * dépendent pas de cette fréquence.
 */
object NetworkCadence {

    /** Ce que la boucle fait à ce passage. */
    data class Plan(val evaluate: Boolean, val launchNetwork: Boolean, val launchLocation: Boolean, val localSlowWork: Boolean)

    /** Ce que le cycle réseau doit faire maintenant. */
    data class Due(val fullSync: Boolean, val commands: Boolean)

    /**
     * @param tick numéro du passage (un par seconde)
     * @param slowEvery les travaux lents (réseau, localisation, notification) tous les N passages
     * @param networkRunning un cycle réseau tourne encore
     * @param locationRunning un relevé de localisation tourne encore
     */
    fun plan(tick: Long, slowEvery: Long, networkRunning: Boolean, locationRunning: Boolean): Plan {
        val slow = tick % slowEvery == 0L
        return Plan(
            evaluate = true,                         // jamais conditionné au réseau
            launchNetwork = slow && !networkRunning, // jamais deux cycles réseau à la fois
            launchLocation = slow && !locationRunning,
            localSlowWork = slow,
        )
    }

    /** Commandes, messages, « Faire sonner », réponses aux demandes : jamais soumis à la fréquence des relevés. */
    const val COMMANDS_MS = 15_000L
    /** Synchro complète des règles (inventaire, suspensions) : ~5 min. */
    const val FULL_SYNC_MS = 300_000L

    /** Bornes du serveur (migration 0057) et défaut du parent. */
    const val REPORT_MIN_MINUTES = 1
    const val REPORT_MAX_MINUTES = 240
    const val REPORT_DEFAULT_MINUTES = 15
    /** Relevé échoué (réseau…) : nouvel essai après ce délai, sans dépasser la fréquence. */
    const val REPORT_RETRY_MS = 120_000L

    /** Fréquence choisie (minutes, null = défaut), bornée, en millisecondes. */
    fun reportIntervalMs(minutes: Int?): Long =
        (minutes ?: REPORT_DEFAULT_MINUTES).coerceIn(REPORT_MIN_MINUTES, REPORT_MAX_MINUTES) * 60_000L

    /**
     * Le relevé est-il dû ? Horloge monotone.
     * @param lastSuccess dernier relevé RÉUSSI (null = aucun dans ce processus)
     * @param lastAttempt dernière tentative, réussie ou non (null = aucune → tout de suite)
     */
    fun reportDue(now: Long, lastSuccess: Long?, lastAttempt: Long?, intervalMs: Long): Boolean {
        if (lastAttempt == null) return true
        // Dernière tentative réussie : on attend la fréquence choisie.
        if (lastSuccess != null && lastSuccess >= lastAttempt) return now - lastSuccess >= intervalMs
        // Dernière tentative en échec : nouvel essai plus tôt, jamais plus souvent que la fréquence.
        return now - lastAttempt >= minOf(intervalMs, REPORT_RETRY_MS)
    }

    /** Instant (monotone) du prochain relevé prévu, selon la même règle que [reportDue]. */
    fun nextReportAt(lastSuccess: Long?, lastAttempt: Long?, intervalMs: Long): Long? {
        if (lastAttempt == null) return null
        if (lastSuccess != null && lastSuccess >= lastAttempt) return lastSuccess + intervalMs
        return lastAttempt + minOf(intervalMs, REPORT_RETRY_MS)
    }

    /**
     * Filet de secours (tâche WorkManager horaire) : relevé seulement si le service
     * n'en a pas envoyé depuis la fréquence choisie (moins une minute de marge).
     * Horloge MURALE (la tâche survit au processus) ; heure reculée : relevé.
     */
    fun fallbackShouldReport(nowWall: Long, lastSuccessWall: Long?, intervalMs: Long): Boolean {
        if (lastSuccessWall == null || nowWall < lastSuccessWall) return true
        return nowWall - lastSuccessWall >= intervalMs - FALLBACK_MARGIN_MS
    }
    private const val FALLBACK_MARGIN_MS = 60_000L

    /** null = jamais fait → tout de suite. Horloge monotone (elapsedRealtime). */
    fun due(now: Long, lastFullSync: Long?, lastCommands: Long?, fullSyncMs: Long, commandsMs: Long): Due = Due(
        fullSync = lastFullSync == null || now - lastFullSync >= fullSyncMs,
        commands = lastCommands == null || now - lastCommands >= commandsMs,
    )
}
