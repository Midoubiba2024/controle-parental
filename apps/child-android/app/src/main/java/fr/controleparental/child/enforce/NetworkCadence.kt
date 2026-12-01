package fr.controleparental.child.enforce

/**
 * LOT 13a (K4) — Ordonnancement de la boucle du service (pur, testable).
 *
 * La boucle LOCALE évalue l'écran de pause à CHAQUE passage (~1 s), sans jamais
 * attendre le réseau : le travail réseau est lancé dans une coroutine à part, au
 * plus une à la fois ([plan]), et ses cadences sont calculées à partir de
 * l'horloge monotone ([due]).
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

    /** null = jamais fait → tout de suite. Horloge monotone (elapsedRealtime). */
    fun due(now: Long, lastFullSync: Long?, lastCommands: Long?, fullSyncMs: Long, commandsMs: Long): Due = Due(
        fullSync = lastFullSync == null || now - lastFullSync >= fullSyncMs,
        commands = lastCommands == null || now - lastCommands >= commandsMs,
    )
}
