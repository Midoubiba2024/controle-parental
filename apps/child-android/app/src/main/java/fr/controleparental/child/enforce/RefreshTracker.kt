package fr.controleparental.child.enforce

/**
 * LOT 17 (revue B1) — « Actualiser maintenant » (refresh_report) SANS bloquer le
 * canal des commandes : le relevé (plusieurs requêtes, parfois lent) tourne HORS
 * du verrou des commandes. À la relève, la commande est :
 *  - lancée en arrière-plan la première fois ([take] rend null : rien à rapporter
 *    encore, la commande reste « reçue ») ;
 *  - ignorée tant que son relevé tourne (null) — « Faire sonner », pause,
 *    verrouillage, messages… passent pendant ce temps ;
 *  - rapportée dès que son résultat est prêt ([complete] puis [take]).
 * Résultat null (état transitoire) : relancée à la relève suivante.
 * Logique pure (aucune dépendance Android), testée par RefreshTrackerTest.
 */
object RefreshTracker {

    private val lock = Any()
    private val inFlight = HashSet<String>()
    private val results = LinkedHashMap<String, CommandPolicy.Outcome?>()
    private const val MAX_RESULTS = 32

    /** Résultat prêt pour [id], sinon null après avoir lancé [launch] (une seule fois). */
    fun take(id: String, launch: () -> Unit): CommandPolicy.Outcome? {
        synchronized(lock) {
            if (results.containsKey(id)) {
                val outcome = results.remove(id)
                if (outcome != null) return outcome
                // null : transitoire, on relance ci-dessous.
            }
            if (id in inFlight) return null
            inFlight += id
        }
        try {
            launch()
        } catch (e: RuntimeException) {
            synchronized(lock) { inFlight -= id }
            throw e
        }
        return null
    }

    /** Fin du relevé de [id] : son compte rendu partira à la prochaine relève. */
    fun complete(id: String, outcome: CommandPolicy.Outcome?) {
        synchronized(lock) {
            inFlight -= id
            results[id] = outcome
            while (results.size > MAX_RESULTS) results.remove(results.keys.first())
        }
    }

    fun running(id: String): Boolean = synchronized(lock) { id in inFlight }

    /** Tests uniquement. */
    internal fun reset() = synchronized(lock) { inFlight.clear(); results.clear() }
}
