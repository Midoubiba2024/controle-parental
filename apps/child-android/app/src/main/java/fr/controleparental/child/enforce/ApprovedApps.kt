package fr.controleparental.child.enforce

/**
 * LOT 13a — Validation des nouvelles applis (B2), partie pure et testable.
 *
 * La « base » des applis connues est figée à la première synchronisation (les
 * applis déjà présentes). Une appli installée ensuite est « nouvelle » tant que :
 *   * le parent ne l'a pas VALIDÉE (demande de validation acceptée — l'appli reste
 *     alors soumise à toutes les limites), ni
 *   * posé sur elle une règle « Autoriser », « Toujours autoriser » ou « Limiter ».
 */
object ApprovedApps {

    /**
     * Nouvelle base à enregistrer, ou null s'il n'y a rien à écrire.
     * @param current base actuelle (null = pas encore de base)
     * @param installed applis à icône actuellement installées
     * @param validated applis validées par le parent (lues sur le serveur)
     *
     * Un inventaire VIDE (lecture en échec) ne fige jamais la base : sinon toutes
     * les applis du téléphone deviendraient « nouvelles » d'un coup.
     */
    fun merge(current: Set<String>?, installed: Set<String>, validated: Set<String>): Set<String>? {
        if (current == null) return if (installed.isEmpty()) null else installed + validated
        val merged = current + validated
        return if (merged.size == current.size) null else merged
    }

    /**
     * Base à passer au moteur pour [pkg], ou null si la validation ne le concerne
     * pas : seules les applis À ICÔNE installées par l'utilisateur peuvent être
     * « nouvelles ». Les composants sans icône (non listés dans la base de départ)
     * et les applis du système ne sont jamais mis en attente.
     */
    fun baselineFor(approved: Set<String>?, launchable: Boolean, system: Boolean): Set<String>? =
        approved.takeIf { launchable && !system }
}

/**
 * Périodes où l'écran de pause recouvrait une appli, pour le jour en cours
 * (pur, testable). Ce temps n'est pas compté dans les limites ; persisté pour
 * survivre à un redémarrage du service.
 */
class BlockedIntervals(intervals: List<Pair<Long, Long>> = emptyList(), private var openSince: Long = 0L) {

    private val closed = ArrayList(intervals)

    fun shown(now: Long) { if (openSince == 0L) openSince = now }

    fun hidden(now: Long) {
        if (openSince == 0L) return
        if (now > openSince) closed += openSince to now
        openSince = 0L
    }

    /** Oublie ce qui précède [from] (changement de jour). */
    fun dropBefore(from: Long) {
        closed.removeAll { it.second <= from }
    }

    /**
     * Événements à rejouer au démarrage. Une période restée ouverte (service tué
     * pendant l'affichage) est close à [now].
     */
    fun toEvents(now: Long): List<ForegroundTracker.Event> {
        val all = if (openSince != 0L && now > openSince) closed + (openSince to now) else closed
        return all.flatMap { (from, to) ->
            listOf(
                ForegroundTracker.Event(ForegroundTracker.Type.BLOCK_SHOWN, null, null, from),
                ForegroundTracker.Event(ForegroundTracker.Type.BLOCK_HIDDEN, null, null, to),
            )
        }
    }

    fun serialize(): String =
        closed.joinToString(";") { "${it.first}-${it.second}" } + "|" + openSince

    companion object {
        fun parse(s: String?): BlockedIntervals {
            val parts = s?.split('|') ?: return BlockedIntervals()
            if (parts.size != 2) return BlockedIntervals()
            val list = parts[0].split(';').mapNotNull { item ->
                val p = item.split('-')
                if (p.size != 2) return@mapNotNull null
                val a = p[0].toLongOrNull() ?: return@mapNotNull null
                val b = p[1].toLongOrNull() ?: return@mapNotNull null
                a to b
            }
            return BlockedIntervals(list, parts[1].toLongOrNull() ?: 0L)
        }
    }
}
