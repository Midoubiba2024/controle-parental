package fr.controleparental.child.ui.model

/**
 * LOT 16 — Autorisations REGROUPÉES dans « Réglages » :
 *  - tout ce qui est nécessaire est accordé → une seule carte verte « Tout fonctionne »
 *    (le détail reste consultable) ;
 *  - sinon → d'abord les seules cartes À CORRIGER, puis les autorisations facultatives
 *    non accordées, et ce qui est déjà activé reste consultable.
 * Aucune autorisation n'est jamais cachée : elle est seulement rangée.
 */
object PermissionGroups {

    data class Groups(
        val allRequiredGranted: Boolean,
        val requiredCount: Int,
        val toFix: List<PermissionUi>,
        val optionalMissing: List<PermissionUi>,
        val granted: List<PermissionUi>,
    )

    fun of(items: List<PermissionUi>): Groups {
        val required = items.filter { it.required }
        val toFix = required.filter { !it.granted }
        return Groups(
            allRequiredGranted = toFix.isEmpty(),
            requiredCount = required.size,
            toFix = toFix,
            optionalMissing = items.filter { !it.required && !it.granted },
            granted = items.filter { it.granted },
        )
    }
}

/**
 * #36 — Carte « Un réglage est grisé ? » et son bouton « Ouvrir les infos de
 * l'application » : seulement si l'application vient d'un FICHIER (Android 13+ peut
 * alors griser certains réglages, « Paramètre restreint ») ET qu'une autorisation
 * soumise à ces « paramètres restreints » est réellement nécessaire et manque encore :
 * accès à l'usage, superposition, administrateur de l'appareil, et accès aux
 * notifications seulement quand l'analyse de bien-être est activée (préado / ado).
 * Elle disparaît d'elle-même une fois tout accordé, et revient si l'une est retirée
 * (états relus à chaque retour sur l'écran). Inchangé : le bouton de la carte
 * Batterie quand elle est « Restreinte ».
 */
object RestrictedSettings {
    fun shouldShow(
        installedFromFile: Boolean,
        usageGranted: Boolean,
        overlayGranted: Boolean,
        adminGranted: Boolean,
        notificationAccessNeeded: Boolean,
        notificationAccessGranted: Boolean,
    ): Boolean = installedFromFile &&
        (!usageGranted || !overlayGranted || !adminGranted || (notificationAccessNeeded && !notificationAccessGranted))

    /**
     * LOT 24 — Forme de l'aide (constat du 10/12/2026, Samsung Android 16 : la carte orange
     * restait sous la carte verte « Tout fonctionne », le parent a cru qu'il restait
     * quelque chose à régler) :
     *  - [Display.CARD] : la carte orange, seulement si au moins une autorisation
     *    NÉCESSAIRE manque ;
     *  - [Display.LINK] : sinon (toutes les nécessaires accordées, une facultative soumise
     *    aux paramètres restreints manque encore) un lien discret replié ;
     *  - [Display.NONE] : rien à dire.
     */
    enum class Display { NONE, LINK, CARD }

    fun display(shouldShow: Boolean, allRequiredGranted: Boolean): Display = when {
        !shouldShow -> Display.NONE
        allRequiredGranted -> Display.LINK
        else -> Display.CARD
    }
}
