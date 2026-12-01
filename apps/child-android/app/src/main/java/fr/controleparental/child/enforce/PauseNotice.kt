package fr.controleparental.child.enforce

/**
 * LOT 13a — Consigne affichée DANS l'écran de pause (échec d'appel, d'accueil ou
 * de demande), rattachée à UN écran (pur, testable) :
 *   * effacée dès que le contenu de l'écran change (autre appli, autre motif,
 *     demande passée « en attente » après un renvoi réussi…) ;
 *   * [showFor] n'affiche la consigne que si l'écran est toujours celui de
 *     l'appli et du motif concernés — jamais sur l'écran d'une autre appli.
 */
class PauseNotice {
    private var model: PauseScreenModel? = null

    var text: String? = null
        private set

    /** Nouvel écran affiché (null = écran retiré). */
    fun onModel(m: PauseScreenModel?) {
        if (m != model) text = null
        model = m
    }

    fun clear() {
        text = null
    }

    /** true si la consigne est affichée (même appli, même motif). */
    fun showFor(pkg: String, reason: BlockReason, message: String): Boolean {
        val m = model ?: return false
        if (m.pkg != pkg || m.reason != reason) return false
        text = message
        return true
    }
}
