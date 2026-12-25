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
 *
 * LOT 30 — console du parent ouverte (DirectMode) : relevé chaque minute
 * ([effectiveReportIntervalMs]) ; page « Règles d'accès » ouverte, ou téléphone qui
 * sonne : relève RAPIDE des commandes ([fastPullDue]), en plus du cycle de 15 s, dans sa
 * propre coroutine. [COMMANDS_MS] ne change pas : cette échéance porte aussi la veille du
 * filtrage, la mise à jour, les messages, les demandes et le signal léger.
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

    /** LOT 30 — console du parent ouverte : un relevé par minute. */
    const val DIRECT_REPORT_MS = 60_000L

    /**
     * LOT 30 — intervalle du relevé MAINTENANT : une minute tant que la console d'un
     * parent est ouverte ([direct]), sinon la fréquence choisie ([chosenMs]) — retour tout
     * seul à la fin de l'échéance. Jamais plus lent que la fréquence choisie.
     */
    fun effectiveReportIntervalMs(chosenMs: Long, direct: Boolean): Long =
        if (direct) minOf(chosenMs, DIRECT_REPORT_MS) else chosenMs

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

    /** LOT 30 — le téléphone sonne (une minute au plus) : « Arrêter la sonnerie » est attendu. */
    const val RING_PULL_MS = 2_000L
    /** LOT 30 — page « Règles d'accès » ouverte chez le parent. */
    const val FAST_PULL_MS = 3_000L

    /** Rythme de la relève rapide des commandes ; null = aucune (cycle normal de 15 s seulement). */
    fun fastPullMs(ringing: Boolean, fastCommands: Boolean): Long? = when {
        ringing -> RING_PULL_MS
        fastCommands -> FAST_PULL_MS
        else -> null
    }

    /**
     * Lancer une relève rapide à ce passage de la boucle ? Horloge monotone.
     * @param lastStart début de la relève rapide précédente (null = aucune → tout de suite)
     * @param running la précédente tourne encore : jamais deux à la fois
     */
    fun fastPullDue(now: Long, lastStart: Long?, running: Boolean, ringing: Boolean, fastCommands: Boolean): Boolean {
        if (running) return false
        val every = fastPullMs(ringing, fastCommands) ?: return false
        return lastStart == null || now - lastStart >= every
    }
}
