package fr.controleparental.child.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * LOT 30 — MODE DIRECT : un parent a sa console ouverte sur cet enfant. Le serveur donne
 * le temps restant (signal léger, [SyncHint]) ; tant qu'il court, le relevé part chaque
 * minute, et les commandes sont relevées plus souvent si le parent est sur la page
 * « Règles d'accès ». Seul le RYTHME change : mêmes données, mêmes conditions (rien ne
 * part sans notification de supervision visible, ReportRunner).
 *
 * L'échéance est gardée EN MÉMOIRE, sur l'horloge monotone (aucun réglage de l'heure ne
 * la prolonge), rattachée à l'appareil appairé, et bornée à [MAX_MS] quoi que réponde le
 * serveur. Console fermée, cachée ou plantée, réseau perdu, service redémarré : elle
 * passe ou disparaît, et la fréquence choisie par le parent reprend toute seule. Rien
 * n'est écrit dans ReportPrefs : la fréquence choisie ne change pas.
 */
object DirectMode {

    /**
     * RÉGLAGE UNIQUE — ligne « En ce moment, tes parents ont leur application ouverte… »
     * de « Mes données ». `false` la retire ; la phrase permanente (« Quand tes parents ont
     * leur application ouverte… ») reste affichée dans tous les cas.
     */
    const val SHOW_LIVE_LINE = true

    /** Plafond d'une échéance reçue (le serveur donne 90 s). */
    const val MAX_MS = 5 * 60_000L

    /** Temps restant reçu : ni négatif, ni au-delà de [MAX_MS]. */
    fun boundedMs(ms: Long): Long = ms.coerceIn(0L, MAX_MS)

    /** Échéances (horloge monotone, ms) données pour l'appareil [deviceId]. */
    data class Window(val deviceId: String, val reportUntil: Long, val commandsUntil: Long) {

        fun reportsEachMinute(deviceId: String?, now: Long): Boolean = this.deviceId == deviceId && now < reportUntil

        fun fastCommands(deviceId: String?, now: Long): Boolean = this.deviceId == deviceId && now < commandsUntil

        companion object {
            /**
             * Échéances d'après le signal [hint], demandé à l'instant [askedAt] : le temps
             * restant est compté depuis la DEMANDE, donc jamais plus long que ce que le
             * serveur a donné. null = rien en cours.
             */
            fun of(deviceId: String, hint: SyncHint.Hint, askedAt: Long): Window? {
                val live = boundedMs(hint.liveReportMs ?: 0L)
                val fast = boundedMs(hint.fastCommandsMs)
                return if (live == 0L && fast == 0L) null else Window(deviceId, askedAt + live, askedAt + fast)
            }
        }
    }

    private val _window = MutableStateFlow<Window?>(null)

    /** Mode direct en cours (null = non). Écrit par le service, lu par l'écran « Mes données ». */
    val window: StateFlow<Window?> = _window.asStateFlow()

    /** Dernier signal reçu : il remplace le précédent, y compris pour l'arrêter. */
    fun update(window: Window?) { _window.value = window }

    /** Service arrêté : plus aucun relevé ne part, l'écran ne doit pas dire le contraire. */
    fun clear() { _window.value = null }

    /**
     * Afficher à l'enfant la ligne « En ce moment… » ? Seulement si c'est vrai : console
     * ouverte ET supervision visible (sinon aucun relevé ne part).
     */
    fun showsLiveLine(window: Window?, deviceId: String?, now: Long, supervisionVisible: Boolean): Boolean =
        SHOW_LIVE_LINE && supervisionVisible && window != null && window.reportsEachMinute(deviceId, now)
}

/** LOT 30 — déclaration « je connais le mode direct » déjà faite : pour quel appareil, par quelle version. */
data class DirectAckMemo(val deviceId: String, val versionCode: Int) {
    companion object {
        /** À déclarer ? Une fois par appairage ([deviceId]) et par version de l'appli. */
        fun needsAck(last: DirectAckMemo?, deviceId: String, versionCode: Int): Boolean =
            last != DirectAckMemo(deviceId, versionCode)

        /**
         * Refus du serveur (fonction absente, appareil retiré…) : on ne redemande que dix
         * minutes après. Panne passagère (réseau, session, serveur) : à la relève suivante.
         */
        fun waitsBeforeRetry(errorCode: String): Boolean = errorCode.startsWith("http_4") && !errorCode.startsWith("http_401")
    }
}
