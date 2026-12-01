package fr.controleparental.child.location

/**
 * LOT 13d (S5) — Règles PURES : une position peut-elle être demandée MAINTENANT ?
 * (matrice : docs/15-LOT13-FIABILITE.md §1.3).
 *
 * Avec la position « pendant l'utilisation » seulement, Android ne la donne que si
 * l'app est à l'écran OU si le service de supervision a obtenu un accès effectif
 * (type `location` accepté dans une situation qui l'autorise, voir
 * FgsPolicy.locationEffective). Après un redémarrage, une mise à jour ou une
 * relance automatique, ce n'est souvent pas le cas : on le DIT (au parent par le
 * résultat de la commande, à l'enfant pendant un SOS) au lieu de tenter un relevé
 * voué à l'échec et d'annoncer à tort « localisation impossible ».
 */
object LocationAccess {

    enum class Access {
        /** Une position peut être demandée. */
        OK,
        /** Aucune autorisation de position sur le téléphone. */
        NO_PERMISSION,
        /** « Pendant l'utilisation » seulement, app fermée, service sans accès : il faut ouvrir l'app. */
        NEEDS_APP_OPEN,
    }

    /**
     * [hasBackground] : position « toujours autorisée » (vrai avant Android 10, où
     * cette distinction n'existe pas) ; [appVisibleNow] : app à l'écran ;
     * [fgsLocationEffective] : accès effectif du service (SupervisionService).
     */
    fun classify(
        hasPermission: Boolean,
        hasBackground: Boolean,
        appVisibleNow: Boolean,
        fgsLocationEffective: Boolean,
    ): Access = when {
        !hasPermission -> Access.NO_PERMISSION
        hasBackground || appVisibleNow || fgsLocationEffective -> Access.OK
        else -> Access.NEEDS_APP_OPEN
    }

    /** Check-in à la demande : résultat à rendre SANS tenter de relevé, ou null si on peut le tenter. */
    fun checkInBlocked(access: Access): CheckInResult? = when (access) {
        Access.OK -> null
        Access.NO_PERMISSION -> CheckInResult.NO_PERMISSION
        Access.NEEDS_APP_OPEN -> CheckInResult.NEEDS_APP_OPEN
    }

    /** Avis à l'enfant « ton SOS est actif, mais ta position ne peut pas être envoyée ». */
    enum class SosNotice { NONE, SHOW, CANCEL }

    /**
     * [access] : accès à la position au moment du relevé SOS (null : pas de relevé) ;
     * [episode] : SOS local en cours de diffusion (null : aucun) ; [noticedEpisode] :
     * épisode déjà signalé à l'enfant ; [shown] : l'avis est (peut-être) affiché.
     * Une fois par épisode ; retiré dès qu'il n'est plus vrai (accès revenu, SOS
     * clos ou hors de sa fenêtre de diffusion).
     */
    fun sosNotice(access: Access?, episode: String?, noticedEpisode: String?, shown: Boolean): SosNotice = when {
        episode == null || access == null || access == Access.OK -> if (shown) SosNotice.CANCEL else SosNotice.NONE
        episode == noticedEpisode -> SosNotice.NONE
        else -> SosNotice.SHOW
    }
}
