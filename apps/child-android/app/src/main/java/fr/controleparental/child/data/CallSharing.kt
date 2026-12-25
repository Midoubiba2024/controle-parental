package fr.controleparental.child.data

/**
 * LOT 38 — Accord de l'enfant pour le détail de ses appels, tel que le SERVEUR l'a enregistré
 * pour cet appairage ([deviceId]). [since] : instant donné par le serveur ; il ne sert qu'à
 * distinguer deux accords, jamais à une comparaison avec l'heure du téléphone.
 */
data class CallSharing(val deviceId: String, val since: String)

/**
 * LOT 38 — Point de départ de la lecture du journal d'appels, gardé EN MÉMOIRE seulement.
 *
 * Invariant (c) : rien d'avant l'accord, d'une coupure ni d'un autre appairage. Les dates ne
 * suffisent pas : si l'heure du téléphone est avancée puis remise, un repère daté reste dans le
 * futur et plus aucun appel ne part. Le point retient donc la dernière LIGNE du journal
 * (numéro d'ordre donné par Android, toujours croissant) et l'heure où on l'a lue :
 *  - nouvel accord, nouvel appairage ou autorisation retirée : nouveau point ;
 *  - application relancée (c'est une coupure, VisibilityGaps) : mémoire vide, nouveau point.
 * Prix connu (docs/26 §5) : les appels passés juste avant un arrêt de l'application et pas
 * encore envoyés ne partent jamais.
 */
class CallStart {

    /** [lastId] : dernière ligne déjà vue ; [startedAt] : heure du téléphone à la création. */
    data class Point(val sharing: CallSharing, val lastId: Long, val startedAt: Long)

    private var point: Point? = null

    @Synchronized fun current(): Point? = point

    @Synchronized fun open(p: Point) { point = p }

    /** Avance jusqu'à la ligne [lastId] ; null si le point a changé entre-temps. */
    @Synchronized fun advance(from: Point, lastId: Long): Point? =
        if (point == from) from.copy(lastId = lastId).also { point = it } else null

    @Synchronized fun clear() { point = null }

    /**
     * Une coupure terminée à [endedAt] vient d'être oubliée (VisibilityGaps, 4 jours) : un appel
     * de cette coupure, pas encore lu, ne pourrait plus être écarté. On repart du présent.
     */
    @Synchronized fun onGapForgotten(endedAt: Long) {
        if (point?.let { endedAt > it.startedAt } == true) point = null
    }

    companion object {
        /** Un seul point par processus : service, tâche de fond et écrans le partagent. */
        val shared = CallStart()
    }
}
