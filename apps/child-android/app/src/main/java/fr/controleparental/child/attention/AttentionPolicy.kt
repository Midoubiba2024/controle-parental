package fr.controleparental.child.attention

import fr.controleparental.child.enforce.CommandPolicy
import fr.controleparental.child.enforce.RingPolicy
import fr.controleparental.child.enforce.SystemExemptions
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 19 — Décisions PURES (testées sans Android) du message des parents en plein
 * écran (#38) et de l'arrêt de la sonnerie (#39). AttentionCoordinator,
 * RingController et les écrans les appliquent.
 *
 * Règles non négociables :
 *   * rien n'est posé par-dessus un appel en cours (112 compris), le composeur ou
 *     l'écran d'urgence du système, ni l'écran SOS de l'appli : le message attend
 *     et s'affiche juste après ([decide] → [Display.DEFER]) ;
 *   * l'enfant peut toujours fermer la carte (« J'ai lu ») et appeler le 112 ;
 *   * un message Important ne sonne qu'une fois toutes les 5 minutes au plus
 *     ([chimeAllowed]) : pas de harcèlement par sonneries ;
 *   * la sonnerie s'arrête par le bouton à l'écran, un bouton physique (volume,
 *     marche/arrêt), la commande du parent, au bout d'une minute ou quand un appel
 *     commence — et le volume d'alarme est rétabli DANS TOUS LES CAS ([ringStopPlan]).
 */
object AttentionPolicy {

    // --- Niveau du message ----------------------------------------------------

    enum class Level { NORMAL, IMPORTANT }

    /** Niveau d'une commande `message` ; absent ou inconnu : Normal (consoles d'avant le LOT 19). */
    fun levelOf(payload: JSONObject?): Level =
        if (payload?.optString("level") == "important") Level.IMPORTANT else Level.NORMAL

    // --- Où et comment afficher -------------------------------------------------

    enum class Display {
        /** Appel, écran d'urgence ou SOS : rien n'est posé, on réessaie au passage suivant. */
        DEFER,
        /** Écran allumé et déverrouillé : superposition (autorisation de l'écran de pause). */
        OVERLAY,
        /** Écran éteint ou verrouillé : notification plein écran (par-dessus l'écran verrouillé). */
        FULL_SCREEN,
        /** Repli : notification prioritaire (heads-up), qui ouvre la carte quand on la touche. */
        PRIORITY_NOTIFICATION,
        /** Rien n'est affichable (notifications coupées, ni superposition ni plein écran). */
        NONE,
    }

    /** État de l'appareil au moment de décider (lu par AttentionCoordinator). */
    data class Screen(
        val inCall: Boolean,
        val emergencyInFront: Boolean,
        val sosInFront: Boolean,
        val screenOn: Boolean,
        val keyguardLocked: Boolean,
        val canOverlay: Boolean,
        val canFullScreen: Boolean,
        val notificationsAllowed: Boolean,
    )

    /**
     * Affichage d'un message Important. L'appel, l'écran d'urgence et l'écran SOS
     * passent avant TOUT : même une notification plein écran pourrait recouvrir le
     * composeur d'urgence ouvert depuis l'écran verrouillé.
     */
    fun decide(s: Screen): Display = when {
        s.inCall || s.emergencyInFront || s.sosInFront -> Display.DEFER
        s.screenOn && !s.keyguardLocked && s.canOverlay -> Display.OVERLAY
        (!s.screenOn || s.keyguardLocked) && s.canFullScreen && s.notificationsAllowed -> Display.FULL_SCREEN
        s.notificationsAllowed -> Display.PRIORITY_NOTIFICATION
        else -> Display.NONE
    }

    /**
     * Écran « Arrêter la sonnerie » : superposition si l'écran est allumé et
     * déverrouillé ; sinon c'est la notification plein écran de la sonnerie qui
     * l'affiche (null = rien à poser soi-même). Jamais par-dessus un appel (la
     * sonnerie s'arrête de toute façon), l'écran d'urgence ou l'écran SOS.
     */
    fun ringOverlay(s: Screen): Boolean =
        !s.inCall && !s.emergencyInFront && !s.sosInFront && s.screenOn && !s.keyguardLocked && s.canOverlay

    /** Code de résultat rapporté au parent pour un message Important (null = non affichable). */
    fun messageResultCode(d: Display): String? = when (d) {
        Display.DEFER -> MESSAGE_WAITING
        Display.OVERLAY, Display.FULL_SCREEN -> MESSAGE_FULLSCREEN
        Display.PRIORITY_NOTIFICATION -> MESSAGE_PRIORITY_NOTIFICATION
        Display.NONE -> null
    }

    const val MESSAGE_FULLSCREEN = "message_fullscreen"
    const val MESSAGE_WAITING = "message_waiting"
    const val MESSAGE_PRIORITY_NOTIFICATION = "message_priority_notification"
    const val RING_STOPPED = "ring_stopped"
    const val RING_NOT_RINGING = "ring_not_ringing"

    /**
     * Écran d'urgence du système au premier plan : composeurs, écrans d'appel,
     * SOS / assistance d'urgence ([SystemExemptions.emergency]), sauf l'interface
     * système, l'accueil et notre appli ([notScreenTime] : accueil système, notre
     * appli, interface système).
     */
    fun isEmergencyScreen(pkg: String?, emergency: Set<String>, notScreenTime: Set<String>): Boolean =
        pkg != null && pkg in emergency && pkg !in notScreenTime && pkg !in SystemExemptions.SYSTEM_CORE

    /** Durée pendant laquelle un SOS déclenché sur ce téléphone compte comme « écran SOS ouvert ». */
    const val SOS_SCREEN_MS = 30 * 60_000L

    /** L'écran SOS de l'appli est-il ouvert (appli à l'écran et SOS récent de ce démarrage) ? */
    fun sosInFront(appOnScreen: Boolean, sosStartedElapsed: Long?, sosBoot: Int?, currentBoot: Int, nowElapsed: Long): Boolean {
        if (!appOnScreen || sosStartedElapsed == null || sosBoot == null) return false
        if (sosBoot != currentBoot) return false
        return nowElapsed - sosStartedElapsed in 0..SOS_SCREEN_MS
    }

    // --- Son ------------------------------------------------------------------

    const val CHIME_MIN_INTERVAL_MS = 5 * 60_000L
    const val CHIME_MAX_MS = 4_000L

    /**
     * Le message Important peut-il sonner ? Jamais pendant un appel, jamais quand
     * « Ne pas déranger » coupe les alarmes (réglage jamais modifié), et au plus un
     * son toutes les [CHIME_MIN_INTERVAL_MS] (horloge monotone ; null = jamais sonné).
     */
    fun chimeAllowed(lastChimeElapsed: Long?, nowElapsed: Long, audioMode: Int, interruptionFilter: Int, priorityCategories: Int?): Boolean {
        if (RingPolicy.callInProgress(audioMode)) return false
        if (RingPolicy.blockedByDoNotDisturb(interruptionFilter, priorityCategories)) return false
        if (lastChimeElapsed == null) return true
        val since = nowElapsed - lastChimeElapsed
        return since < 0 || since >= CHIME_MIN_INTERVAL_MS   // < 0 : redémarrage, horloge repartie de zéro
    }

    // --- Messages Importants en attente (pas encore lus) -------------------------

    data class Pending(val id: String, val text: String, val receivedWallMs: Long)

    const val QUEUE_MAX = 5
    const val QUEUE_MAX_AGE_MS = 24 * 60 * 60_000L

    fun queue(json: String?, nowWall: Long): List<Pending> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val at = o.optLong("at", 0L)
            if (nowWall - at > QUEUE_MAX_AGE_MS) return@mapNotNull null
            Pending(id, o.optString("text"), at)
        }
    }

    /** Ajoute (sans doublon), garde les [QUEUE_MAX] plus récents, plus anciens d'abord. */
    fun enqueue(json: String?, p: Pending, nowWall: Long): String {
        val list = queue(json, nowWall).filter { it.id != p.id } + p
        return queueToJson(list.sortedBy { it.receivedWallMs }.takeLast(QUEUE_MAX))
    }

    fun dequeue(json: String?, id: String, nowWall: Long): String =
        queueToJson(queue(json, nowWall).filter { it.id != id })

    private fun queueToJson(list: List<Pending>): String = JSONArray().apply {
        list.forEach { put(JSONObject().put("id", it.id).put("text", it.text).put("at", it.receivedWallMs)) }
    }.toString()

    // --- Accusés à envoyer (réessayés tant que le réseau manque) ----------------

    const val EVENT_READ = "read"
    const val EVENT_RING_END = "ring_end"

    /**
     * Accusé en attente d'envoi. L'heure du geste est gardée en temps ÉCOULÉ depuis
     * le démarrage ([atElapsed], [boot]) : l'âge envoyé au serveur ne dépend pas de
     * l'horloge murale du téléphone. Après un redémarrage, repli sur l'heure murale.
     */
    data class Receipt(
        val commandId: String,
        val event: String,
        val reason: String?,
        val atElapsed: Long,
        val boot: Int,
        val atWall: Long,
    )

    const val OUTBOX_MAX = 20
    const val OUTBOX_MAX_AGE_MS = 24 * 60 * 60_000L

    fun outbox(json: String?): List<Receipt> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val event = o.optString("event").takeIf { it == EVENT_READ || it == EVENT_RING_END } ?: return@mapNotNull null
            Receipt(id, event, o.optString("reason").takeIf { it.isNotEmpty() }, o.optLong("el"), o.optInt("boot", -1), o.optLong("wall"))
        }
    }

    /** Ajoute un accusé (un seul par commande et par événement : le premier geste compte). */
    fun outboxAdd(json: String?, r: Receipt): String {
        val list = outbox(json)
        if (list.any { it.commandId == r.commandId && it.event == r.event }) return outboxToJson(list)
        return outboxToJson((list + r).takeLast(OUTBOX_MAX))
    }

    fun outboxRemove(json: String?, r: Receipt): String =
        outboxToJson(outbox(json).filterNot { it.commandId == r.commandId && it.event == r.event })

    private fun outboxToJson(list: List<Receipt>): String = JSONArray().apply {
        list.forEach {
            val o = JSONObject().put("id", it.commandId).put("event", it.event)
                .put("el", it.atElapsed).put("boot", it.boot).put("wall", it.atWall)
            if (it.reason != null) o.put("reason", it.reason)
            put(o)
        }
    }.toString()

    /** Âge du geste (ms, ≥ 0) à envoyer au serveur, qui le borne lui-même. */
    fun ageMs(r: Receipt, nowElapsed: Long, currentBoot: Int, nowWall: Long): Long =
        if (r.boot != -1 && r.boot == currentBoot) (nowElapsed - r.atElapsed).coerceAtLeast(0L)
        else (nowWall - r.atWall).coerceAtLeast(0L)

    enum class ReceiptAction { SENT, KEEP, DROP }

    /**
     * Suite à donner à la réponse du serveur (`ok`, ou code d'erreur du client :
     * `http_<statut>[:<sqlstate>]`). 55000 = commande pas encore « exécutée » pour le
     * serveur (compte rendu encore en route) : on garde. Autre 4xx : refus
     * définitif (pas notre commande, raison inconnue) : on jette. Réseau, 5xx,
     * session : on garde. Trop vieux : on jette.
     */
    fun receiptAction(errorCode: String?, ageMs: Long): ReceiptAction {
        if (errorCode == null) return ReceiptAction.SENT
        if (ageMs > OUTBOX_MAX_AGE_MS) return ReceiptAction.DROP
        val sqlState = errorCode.substringAfter(':', "")
        if (sqlState == "55000") return ReceiptAction.KEEP
        val status = if (errorCode.startsWith("http_")) errorCode.removePrefix("http_").substringBefore(':').toIntOrNull() else null
        return when {
            status == null -> ReceiptAction.KEEP
            status == 404 -> ReceiptAction.DROP   // RPC absente (migration 0066 pas appliquée)
            status in 400..499 && status !in setOf(401, 408, 429) -> ReceiptAction.DROP
            else -> ReceiptAction.KEEP
        }
    }

    // --- Sonnerie : arrêt ---------------------------------------------------------

    /** Comment la sonnerie s'est arrêtée (valeur rapportée au parent). */
    enum class RingStop(val wire: String) {
        CHILD_BUTTON("child_button"),
        CHILD_KEY("child_key"),
        PARENT("parent"),
        TIMEOUT("timeout"),
        CALL("call"),
        OTHER("other"),
    }

    /** Ce que fait l'arrêt d'une sonnerie, quelle qu'en soit la raison. */
    data class StopPlan(val restoreVolume: Boolean, val cancelVibration: Boolean, val removeScreens: Boolean, val receipt: String?)

    /**
     * Plan d'arrêt : le volume d'alarme est TOUJOURS rétabli, la vibration coupée et
     * l'écran « Arrêter la sonnerie » retiré ; l'accusé (raison) part au parent si la
     * sonnerie venait d'une commande connue.
     */
    fun ringStopPlan(reason: RingStop, commandId: String?): StopPlan =
        StopPlan(restoreVolume = true, cancelVibration = true, removeScreens = true, receipt = commandId?.let { reason.wire })

    /** Compte rendu de la commande « Arrêter la sonnerie ». */
    fun ringStopResultCode(wasRinging: Boolean): String = if (wasRinging) RING_STOPPED else RING_NOT_RINGING

    /** Temps restant avant l'arrêt automatique (jamais négatif). */
    fun ringRemainingMs(startedElapsed: Long, nowElapsed: Long, maxMs: Long = RingPolicy.MAX_MS): Long =
        (maxMs - (nowElapsed - startedElapsed)).coerceIn(0L, maxMs)

    /** « 0:48 » : minutes et secondes restantes, arrondies à la seconde supérieure. */
    fun countdown(remainingMs: Long): String {
        val total = ((remainingMs.coerceAtLeast(0L) + 999L) / 1000L).toInt()
        return String.format(java.util.Locale.ROOT, "%d:%02d", total / 60, total % 60)
    }

    // Codes de touches Android (KeyEvent), recopiés : aucune dépendance Android ici.
    const val KEYCODE_VOLUME_UP = 24
    const val KEYCODE_VOLUME_DOWN = 25
    const val KEYCODE_POWER = 26
    const val KEYCODE_VOLUME_MUTE = 164

    /** Un bouton physique qui arrête la sonnerie (comme un réveil) ? */
    fun isStopKey(keyCode: Int): Boolean =
        keyCode == KEYCODE_VOLUME_UP || keyCode == KEYCODE_VOLUME_DOWN ||
            keyCode == KEYCODE_VOLUME_MUTE || keyCode == KEYCODE_POWER

    /** AudioManager.STREAM_ALARM, recopié. */
    const val STREAM_ALARM = 4

    /**
     * Un changement de volume signalé par Android pendant la sonnerie vient-il d'un
     * bouton de l'enfant ? Le volume d'alarme réglé AU MAXIMUM par la sonnerie
     * elle-même n'en est pas un ; toute autre variation (volume baissé, autre flux
     * réglé par les touches) en est un.
     */
    fun volumeChangeIsChildKey(streamType: Int, newVolume: Int, alarmMax: Int): Boolean =
        !(streamType == STREAM_ALARM && newVolume == alarmMax)

    /** Codes de résultat du LOT 19 tels que rapportés (et connus de la console). */
    val RESULT_CODES = setOf(
        MESSAGE_FULLSCREEN, MESSAGE_WAITING, MESSAGE_PRIORITY_NOTIFICATION, RING_STOPPED, RING_NOT_RINGING,
        CommandPolicy.MESSAGE_SHOWN, CommandPolicy.NOTIFICATIONS_OFF,
    )
}
