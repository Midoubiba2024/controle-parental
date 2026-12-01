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
     * Base à passer au moteur pour un paquet, ou null si la validation ne le
     * concerne pas : seules les applis installées par l'utilisateur, À ICÔNE
     * ([launchable]) ou ESSENTIELLES ([essential] : écran d'accueil tiers choisi
     * comme accueil, qui peut n'avoir aucune icône de lancement), peuvent être
     * « nouvelles ». Les autres composants sans icône (non listés dans la base de
     * départ) et les applis du système ([system]) ne sont jamais mis en attente.
     */
    fun baselineFor(approved: Set<String>?, launchable: Boolean, system: Boolean, essential: Boolean = false): Set<String>? =
        approved.takeIf { (launchable || essential) && !system }
}

/**
 * Périodes où l'écran de pause recouvrait une appli, pour le jour en cours
 * (pur, testable). Ce temps n'est pas compté dans les limites ; persisté pour
 * survivre à un redémarrage du service.
 *
 * K13 : une période restée OUVERTE à la mort du processus est close à son dernier
 * signe de vie ([heartbeat]), jamais à la relance : entre les deux, l'écran de
 * pause n'était plus affiché et l'usage doit compter.
 */
class BlockedIntervals(
    intervals: List<Pair<Long, Long>> = emptyList(),
    private var openSince: Long = 0L,
    private var lastSeen: Long = 0L,
) {

    private val closed = ArrayList(intervals)

    /** Une période d'affichage est en cours (ou l'était à la mort du processus). */
    val isOpen: Boolean get() = openSince != 0L

    fun shown(now: Long) {
        if (openSince == 0L) { openSince = now; lastSeen = now }
    }

    /** Signe de vie pendant l'affichage (à persister, ~toutes les 30 s). Sans effet sinon. */
    fun heartbeat(now: Long) {
        if (openSince != 0L && now > lastSeen) lastSeen = now
    }

    fun hidden(now: Long) {
        if (openSince == 0L) return
        if (now > openSince) closed += openSince to now
        openSince = 0L; lastSeen = 0L
    }

    /**
     * Relance du processus : la période restée ouverte est close à son dernier
     * signe de vie (durée nulle s'il n'y en a aucun). À appeler à la place de
     * [hidden] quand l'affichage n'a pas été vu se terminer.
     */
    fun closeAtLastSignOfLife() {
        if (openSince == 0L) return
        val end = maxOf(openSince, lastSeen)
        if (end > openSince) closed += openSince to end
        openSince = 0L; lastSeen = 0L
    }

    /** Oublie ce qui précède [from] (changement de jour). */
    fun dropBefore(from: Long) {
        closed.removeAll { it.second <= from }
    }

    /**
     * Événements à rejouer (ne modifie rien). Une période ouverte est rejouée
     * jusqu'à son dernier signe de vie, borné à [now] — jamais jusqu'à [now] lui-même.
     */
    fun toEvents(now: Long): List<ForegroundTracker.Event> {
        val end = minOf(now, maxOf(openSince, lastSeen))
        val all = if (openSince != 0L && end > openSince) closed + (openSince to end) else closed
        return all.flatMap { (from, to) ->
            listOf(
                ForegroundTracker.Event(ForegroundTracker.Type.BLOCK_SHOWN, null, null, from),
                ForegroundTracker.Event(ForegroundTracker.Type.BLOCK_HIDDEN, null, null, to),
            )
        }
    }

    /** "a-b;c-d|ouvertDepuis|dernierSigneDeVie" (l'ancien format sans le 3e champ est relu). */
    fun serialize(): String =
        closed.joinToString(";") { "${it.first}-${it.second}" } + "|" + openSince + "|" + lastSeen

    companion object {
        fun parse(s: String?): BlockedIntervals {
            val parts = s?.split('|') ?: return BlockedIntervals()
            if (parts.size != 2 && parts.size != 3) return BlockedIntervals()
            val list = parts[0].split(';').mapNotNull { item ->
                val p = item.split('-')
                if (p.size != 2) return@mapNotNull null
                val a = p[0].toLongOrNull() ?: return@mapNotNull null
                val b = p[1].toLongOrNull() ?: return@mapNotNull null
                a to b
            }
            val openSince = parts[1].toLongOrNull() ?: 0L
            // Ancien format (sans signe de vie) : période ouverte close à son début.
            val lastSeen = if (openSince == 0L) 0L else parts.getOrNull(2)?.toLongOrNull() ?: 0L
            return BlockedIntervals(list, openSince, lastSeen)
        }
    }
}
