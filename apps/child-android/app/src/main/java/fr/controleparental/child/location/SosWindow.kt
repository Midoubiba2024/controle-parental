package fr.controleparental.child.location

/**
 * Diffusion SOS en direct (LOT 12b, T1) : uniquement pour le SOS déclenché SUR
 * CET APPAREIL par l'enfant (identifiant généré localement), et dans la fenêtre
 * de diffusion mesurée en temps ÉCOULÉ depuis le démarrage (insensible à
 * l'horloge murale) — jamais pour une ligne rouverte côté serveur.
 */
object SosWindow {

    fun isLive(
        rowId: String?,
        localId: String?,
        localBoot: Int,
        currentBoot: Int,
        startedElapsedMs: Long,
        nowElapsedMs: Long,
        maxMs: Long,
    ): Boolean {
        if (rowId.isNullOrEmpty() || localId.isNullOrEmpty() || rowId != localId) return false
        // Redémarrage : le temps écoulé repart de zéro, la fenêtre n'est plus mesurable.
        if (localBoot != currentBoot) return false
        val elapsed = nowElapsedMs - startedElapsedMs
        return elapsed in 0..maxMs
    }

    /**
     * LOT 13d — Reprise après un REDÉMARRAGE du téléphone : le temps écoulé repart
     * de zéro, on recale donc le début du SOS sur le nouveau démarrage en
     * retranchant le temps DÉJÀ consommé sur la fenêtre de [maxMs].
     *
     * Temps consommé = le plus grand de (durée de diffusion enregistrée avant
     * l'arrêt, heure murale écoulée depuis le déclenchement) : le temps passé
     * téléphone éteint compte aussi, et reculer l'heure ne rallonge rien.
     *
     * Retourne le nouveau « début » en temps écoulé (peut être négatif), ou null
     * si rien n'est à reprendre : même démarrage, démarrage inconnu, SOS d'avant
     * ce lot (pas d'heure de déclenchement) ou fenêtre terminée.
     */
    fun resumeAfterReboot(
        localBoot: Int,
        currentBoot: Int,
        consumedMs: Long,
        startedWallMs: Long,
        nowWallMs: Long,
        nowElapsedMs: Long,
        maxMs: Long,
    ): Long? {
        if (localBoot == currentBoot || localBoot == -1 || currentBoot == -1) return null
        if (startedWallMs <= 0L) return null
        val spent = consumedSoFar(consumedMs, startedWallMs, nowWallMs)
        if (spent >= maxMs) return null
        return nowElapsedMs - spent
    }

    /** Temps déjà consommé sur la fenêtre (voir [resumeAfterReboot]). */
    fun consumedSoFar(consumedMs: Long, startedWallMs: Long, nowWallMs: Long): Long =
        maxOf(consumedMs.coerceAtLeast(0L), (nowWallMs - startedWallMs).coerceAtLeast(0L))
}
