package fr.controleparental.child

/**
 * GROUPE d'une notification qui doit ALERTER : son, vibration, bandeau ou écran en grand (LOT 37).
 *
 * Android 16 regroupe d'office, dès la deuxième, les notifications d'une appli qui n'ont pas de
 * groupe. Il le fait AVANT de les afficher et les rend silencieuses : « Tes parents font sonner
 * ton téléphone » n'apparaissait plus en grand sur l'écran verrouillé dès qu'une autre alerte
 * attendait. Une notification qui a son groupe arrive normalement ; Android la range avec les
 * autres trois secondes plus tard.
 *
 * NotificationGroupsTest vérifie que chaque notification d'un canal sonore en a un.
 *
 * Pur (sans Android).
 */
object NotificationGroups {
    /** Groupe propre à la notification [id] ([NotificationIds]). */
    fun alert(id: Int): String = "alerte-$id"
}
