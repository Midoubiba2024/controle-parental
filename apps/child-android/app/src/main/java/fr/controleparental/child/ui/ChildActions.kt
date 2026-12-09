package fr.controleparental.child.ui

import fr.controleparental.child.ui.model.PermissionKind

/**
 * LOT 16 — Gestes de l'enfant dans l'interface à onglets. Les écrans (ui/tabs) ne font
 * qu'appeler ces actions ; MyDataScreen les relie aux vrais mécanismes (SOS, composeur,
 * demandes, réglages Android). Par défaut, rien (captures d'écran de référence).
 */
interface ChildActions {
    /** Déclenche un SOS (aucune confirmation : un seul appui). */
    fun sos() {}

    /** Ouvre le composeur (ACTION_DIAL, jamais d'appel automatique) ; null = sans numéro. */
    fun dial(number: String?) {}

    /** « Demander du temps en plus » (demande « pour tout » de l'écran de pause). */
    fun requestExtraTime() {}

    fun permissionAction(kind: PermissionKind) {}

    /** Infos de l'application (« paramètres restreints », batterie « Restreinte »). */
    fun openAppInfo() {}

    fun openFilterScreen() {}

    /** Réglage système « Accès aux notifications » (analyse de bien-être). */
    fun openNotificationAccess() {}

    fun toggleSafetyPause() {}

    companion object {
        val NONE: ChildActions = object : ChildActions {}
    }
}
