package fr.controleparental.child

/**
 * REGISTRE UNIQUE des identifiants de notification de l'app (LOT 13d, revue S17.5).
 *
 * Deux notifications de même identifiant se REMPLACENT sans bruit : un « site
 * bloqué » effaçait ainsi « Tes parents ont verrouillé l'écran ». Or l'invariant
 * « aucune restriction active sans signal visible pour l'enfant » repose sur ces
 * notifications. Tout nouvel identifiant se déclare ICI ; les constantes locales
 * des fichiers (NOTIF_ID, ID_STATUS…) n'en sont que des alias.
 * NotificationIdsTest vérifie : valeurs distinctes, aucune dans la plage des
 * messages du parent, et aucun `notify(` / `startForeground(` qui contourne ce
 * registre.
 *
 * Pur (sans Android).
 */
object NotificationIds {
    // --- Notifications permanentes (services au premier plan) : 1000-1999 -------
    /** Supervision en cours (SupervisionService). */
    const val SUPERVISION = 1001
    /** Filtrage du web : état (LocalDnsVpnService / FilterNotifications, LOT 13b). */
    const val FILTER_STATUS = 1002
    /** « La supervision est arrêtée » (SupervisionWatchdog, LOT 13d). */
    const val SUPERVISION_STOPPED = 1003

    // --- Notifications ponctuelles : 2000-2999 ---------------------------------
    /**
     * Résumé du groupe des messages du parent sur Android 16 (CommandExecutor). Chaque message, sondé
     * ou reçu par commande, a sa propre notification dans la plage [parentMessage].
     */
    const val PARENT_MESSAGE_COMMAND = 2002
    /** Filtrage coupé : « Réactiver » (FilterNotifications, LOT 13b). */
    const val FILTER_ALERT = 2003
    /** Sites bloqués (FilterNotifications, LOT 13b). */
    const val FILTER_BLOCKED = 2004
    /** « Tes parents font sonner ton téléphone » (RingController, LOT 13d). */
    const val RING = 2005
    /** « Tes parents ont verrouillé l'écran » (CommandExecutor, LOT 13d). */
    const val SCREEN_LOCKED = 2006
    /** Message IMPORTANT du parent : plein écran ou repli (AttentionCoordinator, LOT 19). */
    const val PARENT_MESSAGE_IMPORTANT = 2007
    /** Fin de supervision (Unenrollment). */
    const val UNENROLLED = 2010
    /** Administrateur de l'appareil retiré (AdminReceiver). */
    const val DEVICE_ADMIN_REMOVED = 2011
    const val REINFORCED = 2012
    /** SOS sans accès à la position (LocationCoordinator). */
    const val SOS_NOTICE = 2020
    /**
     * Suivi du SOS : « Tes parents ont vu ton SOS », « Aide en route » (SosNotifier,
     * LOT 14). Une notification par SOS : étiquette = id du SOS, même numéro.
     */
    const val SOS_FOLLOW = 2021
    /** « Supervision familiale a été mise à jour (version …) » (AppUpdater, LOT 18). */
    const val APP_UPDATED = 2030
    /** « Autoriser les mises à jour » / « Touche pour installer la mise à jour » (AppUpdater, LOT 18). */
    const val APP_UPDATE_ACTION = 2031
    /** « Mise à jour refusée par ton téléphone » (AppUpdater, LOT 37). */
    const val APP_UPDATE_BLOCKED = 2032
    /** « Tes parents ont demandé où tu es » (LocateNotice, LOT 21). */
    const val LOCATE_REQUESTED = 2040
    /** « Partager le détail de tes appels ? » : demande des parents (CallConsentNotice, LOT 38). */
    const val CALLS_REQUESTED = 2041
    /** Avertissement avant une pause, « encore 5 / 1 minute(s) » (PauseScreenController, LOT 13a). */
    const val PAUSE_WARNING = 2101

    // --- Messages du parent (sondés, ou reçus par commande) : plage réservée -----
    /** Premier identifiant de la plage ; un message = PARENT_MESSAGES_FIRST + (hash % COUNT). */
    const val PARENT_MESSAGES_FIRST = 3000
    const val PARENT_MESSAGES_COUNT = 1000

    /** Identifiant STABLE de la notification du message [id] : ni doublon au re-sondage, ni collision. */
    fun parentMessage(id: String): Int = PARENT_MESSAGES_FIRST + ((id.hashCode() and 0x7fffffff) % PARENT_MESSAGES_COUNT)
}
