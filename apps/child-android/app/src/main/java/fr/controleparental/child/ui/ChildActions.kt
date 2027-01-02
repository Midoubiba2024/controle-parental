package fr.controleparental.child.ui

import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.ui.model.PermissionKind
import fr.controleparental.child.ui.mydata.MyDataPage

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

    fun chooseApp(pkg: String) {}

    /** Affiche l'onglet « Messages » (depuis la carte d'un message, sur l'accueil). */
    fun openMessages() {}
    fun olderMessages() {}
    fun hideMessages(target: fr.controleparental.child.ui.model.HideMessages) {}
    fun react(id: String, emoji: String?) {}
    fun post(text: String, files: List<MessageAttachments.PendingFile>, replyTo: String?) {
        if (replyTo == null) sendMessageWithAttachments(text, files)
    }

    /** Envoie [text] aux parents ; l'issue se lit dans ChatUi. */
    fun sendMessage(text: String) {}

    /** Lot B3 : envoie [text] avec 1 à 3 images ou 1 vidéo / vocal / document choisis par l'enfant. */
    fun sendMessageWithAttachments(text: String, files: List<MessageAttachments.PendingFile>) {
        if (files.isEmpty()) sendMessage(text)
    }

    /** Lot B3 : ouvre une pièce jointe de la conversation via un lien signé court. */
    fun openAttachment(attachment: MessageAttachments.AttachmentUi) {}

    fun permissionAction(kind: PermissionKind) {}

    /** Infos de l'application (« paramètres restreints », batterie « Restreinte »). */
    fun openAppInfo() {}

    fun openFilterScreen() {}

    /** Réglage système « Accès aux notifications » (analyse de bien-être). */
    fun openNotificationAccess() {}

    fun toggleSafetyPause() {}

    // --- LOT 21 — Tes droits (« Mes données ») -----------------------------------------

    /** Ouvre l'écran d'accord, « Mon journal » ou « Mes demandes ». */
    fun openPage(page: MyDataPage) {}

    /** Referme la page ouverte (« Retour », geste retour, onglet touché). */
    fun closePage() {}

    /** Réponse à l'écran d'accord : enregistrée telle quelle (un refus ne coupe rien). */
    fun answerAssent(granted: Boolean) {}

    /** LOT 24 — « Changer ma réponse » : l'écran d'accord propose de nouveau les deux choix. */
    fun changeAssent() {}

    /** LOT 24 — « Garder ma réponse » : retour à la confirmation, rien n'est envoyé. */
    fun keepAssent() {}

    /** LOT 24 — « Retour à l'accueil » : referme la page et affiche l'onglet Accueil. */
    fun closePageToHome() { closePage() }

    fun reloadJournal() {}

    fun loadMoreJournal() {}

    fun submitDataRequest(kind: ComplianceModels.RequestKind, note: String?) {}

    fun cancelDataRequest(id: String) {}

    /** LOT 38 — Détail des appels : « J'accepte » (true), « Je refuse » ou couper l'interrupteur (false). */
    fun answerCalls(accept: Boolean) {}

    /** LOT 38 — Fenêtre d'Android pour lire le journal d'appels, ou ses réglages s'il ne la montre plus. */
    fun allowCallLog() {}

    companion object {
        val NONE: ChildActions = object : ChildActions {}
    }
}
