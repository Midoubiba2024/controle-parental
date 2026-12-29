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
 *   * PRUDENCE (règle n° 3) : la carte en superposition n'est posée que si le
 *     premier plan est CONNU et RÉCENT (service de supervision au premier plan,
 *     accès aux données d'usage) ; sinon, notification seule. Le plein écran par-
 *     dessus l'écran verrouillé n'est lancé que si l'écran est ÉTEINT au moment
 *     de la remise ; après le bouton « 112 » de la carte, plus rien n'est posé
 *     tant qu'un appel dure et pendant [EMERGENCY_HOLD_MS] ensuite ;
 *   * l'enfant peut toujours fermer la carte (« J'ai lu ») et appeler le 112 ;
 *   * un message ne sonne qu'une fois toutes les 15 secondes au plus ([chimeAllowed],
 *     [ChimeCounter]) : pas de harcèlement par sonneries ;
 *   * LOT 36 — la taille et le son sont deux choix séparés du parent ([levelOf],
 *     [soundOf]) ; un message en petit reçu pendant un appel ou un SOS arrive sans
 *     bruit ni bandeau ([small]) ; partout ailleurs il s'affiche en bandeau, même
 *     « Sans son » (27/12/2026 : sans bandeau, le parent le croyait perdu) ;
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

    // --- Son demandé (LOT 36) ---------------------------------------------------

    /** « Avec son » ou « Sans son » ; null : le parent n'a rien dit (console d'avant) → comme avant. */
    fun soundOf(payload: JSONObject?): Boolean? = payload?.opt("sound") as? Boolean

    /**
     * Ce que le téléphone DÉCIDE pour le son en recevant le message : suffixe du code de
     * résultat, seulement quand le parent a choisi ([soundOf]). Le compte rendu part avant le
     * son : jamais « son joué ». La raison n'est JAMAIS dite : elle pourrait révéler un appel.
     */
    enum class Sound(val suffix: String) {
        /** Demandé et permis. */
        ON("_sound_on"),
        /** Sans son, comme demandé. */
        OFF("_sound_off"),
        /** Demandé, mais pas à l'arrivée du message. */
        LIMITED("_sound_limited"),
    }

    /** Code rapporté au parent : [code] seul si le parent n'a pas choisi le son. */
    fun withSound(code: String, sound: Sound?): String = code + (sound?.suffix ?: "")

    /**
     * Son d'un message en grand, à sa réception. [firstInLine] : aucun message plus ancien ne
     * s'affiche avant lui ; [canChime] : [chimeAllowed], sans sonnerie en cours. Un message pas
     * encore affiché pourra sonner quand il le sera : [Sound.LIMITED] en attendant.
     */
    fun largeSound(sound: Boolean?, display: Display, firstInLine: Boolean, canChime: Boolean): Sound? = when {
        sound == null -> null
        !sound -> Sound.OFF
        canChime && firstInLine && display != Display.DEFER -> Sound.ON
        else -> Sound.LIMITED
    }

    /** Où arrive un message en petit. */
    enum class SmallChannel {
        /** Bandeau et son du téléphone, comme toute notification. */
        SOUND,
        /** Bandeau, sans son ni vibration. */
        QUIET,
        /** Ni bandeau, ni son, ni vibration : le message attend dans le volet (règle n° 3). */
        HIDDEN,
    }

    /** Message en petit : son canal, et le son décidé (null : le parent n'a rien dit). */
    data class Small(val channel: SmallChannel, val sound: Sound?)

    /**
     * Message en petit (notification). Règle n° 3 : pendant un appel, devant l'écran SOS ou le
     * composeur, et 2 minutes après ce dernier ([Screen.mustDefer]), OU quand notre appli / l'écran
     * de pause affiche le SOS / 112 ([emergencyUiVisible]), TOUJOURS sur le canal caché (ni son,
     * ni vibration, ni bandeau : jamais de bannière qui recouvre le bouton SOS / 112), même si le
     * parent n'a rien dit du son. Partout ailleurs le message s'affiche en bandeau : « Sans son »,
     * ou trop tôt après un autre son, sur le canal sans bruit.
     */
    fun small(
        sound: Boolean?,
        mustDefer: Boolean,
        canChime: Boolean,
        audible: Boolean,
        emergencyUiVisible: Boolean = false,
    ): Small = when {
        mustDefer || emergencyUiVisible -> Small(SmallChannel.HIDDEN, if (sound == false) Sound.OFF else sound?.let { Sound.LIMITED })
        sound == false -> Small(SmallChannel.QUIET, Sound.OFF)
        sound == null -> Small(SmallChannel.SOUND, null)
        !canChime -> Small(SmallChannel.QUIET, Sound.LIMITED)
        else -> Small(SmallChannel.SOUND, if (audible) Sound.ON else Sound.LIMITED)
    }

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

    /**
     * Premier plan vu par la boucle du service : [known] seulement s'il est récent
     * (lu il y a moins de quelques secondes, service au premier plan, accès aux
     * données d'usage) ; [emergency] : c'est un écran d'urgence du système.
     */
    data class ForegroundProbe(val known: Boolean, val emergency: Boolean) {
        companion object {
            val UNKNOWN = ForegroundProbe(known = false, emergency = false)
        }
    }

    /** Âge maximal d'une lecture du premier plan pour la croire. */
    const val FOREGROUND_FRESH_MS = 3_000L

    /** État de l'appareil au moment de décider (lu par AttentionCoordinator). */
    data class Screen(
        /** Service de supervision au premier plan (sa boucle surveille et retire la carte). */
        val serviceForeground: Boolean,
        /** Premier plan connu et récent ([ForegroundProbe.known]). */
        val foregroundKnown: Boolean,
        /** Appel en cours ou qui sonne (mode audio ; illisible = en appel). */
        val inCall: Boolean,
        val emergencyInFront: Boolean,
        val sosInFront: Boolean,
        /** Bouton « 112 » touché récemment ([emergencyHold]). */
        val emergencyHold: Boolean,
        /** PowerManager.isInteractive : écran allumé. */
        val interactive: Boolean,
        val keyguardLocked: Boolean,
        val canOverlay: Boolean,
        val canFullScreen: Boolean,
        val notificationsAllowed: Boolean,
        /**
         * Écran de pause affiché (avec son bouton 112 fixé en haut, LOT 16), ou notre
         * propre appli au premier plan (SOS et 112 de l'accueil) : jamais recouverts par une
         * superposition — notification à la place.
         */
        val pauseScreenShown: Boolean = false,
        val ownAppInFront: Boolean = false,
    ) {
        /** Une superposition recouvrirait l'écran de pause ou l'appli (SOS, 112). */
        val overlayWouldCoverEmergencyUi: Boolean get() = pauseScreenShown || ownAppInFront
        /** Rien ne doit être posé : appel, écran d'urgence, écran SOS, ou bouton 112 récent. */
        val mustDefer: Boolean get() = inCall || emergencyInFront || sosInFront || emergencyHold
    }

    /**
     * Affichage d'un message Important (prudent : dans le doute, notification seule).
     *   * appel, écran d'urgence, écran SOS, bouton 112 récent → rien (affiché après) ;
     *   * écran ÉTEINT, service au premier plan → notification plein écran (l'écran
     *     s'allume sur la carte) ;
     *   * écran allumé et déverrouillé, premier plan connu, service au premier plan
     *     → superposition (la boucle la retire si la situation change) ;
     *   * tout le reste (écran allumé verrouillé, premier plan inconnu, supervision
     *     arrêtée, autorisation manquante) → notification prioritaire ;
     *   * notifications coupées → rien d'affichable.
     */
    fun decide(s: Screen): Display = when {
        s.mustDefer -> Display.DEFER
        !s.interactive && s.serviceForeground && s.canFullScreen && s.notificationsAllowed -> Display.FULL_SCREEN
        s.interactive && !s.keyguardLocked && s.canOverlay && s.serviceForeground && s.foregroundKnown &&
            !s.overlayWouldCoverEmergencyUi -> Display.OVERLAY
        s.notificationsAllowed -> Display.PRIORITY_NOTIFICATION
        else -> Display.NONE
    }

    /** Attente la plus longue de l'appli au premier plan, et temps entre deux lectures ([awaitForeground]). */
    const val FOREGROUND_WAIT_MS = 8_000L
    const val FOREGROUND_STEP_MS = 250L

    /** Pour afficher en grand, ne manque-t-il que de connaître l'appli au premier plan ? */
    fun onlyForegroundMissing(s: Screen): Boolean =
        !s.foregroundKnown && decide(s) != Display.OVERLAY && decide(s.copy(foregroundKnown = true)) == Display.OVERLAY

    /**
     * Relit l'état tant que seule l'appli au premier plan manque, [FOREGROUND_WAIT_MS] au plus :
     * un message reçu dès le démarrage de l'appli arrive avant le premier passage de la boucle.
     */
    suspend fun awaitForeground(read: () -> Screen, pause: suspend (Long) -> Unit) {
        var waited = 0L
        while (waited < FOREGROUND_WAIT_MS && onlyForegroundMissing(read())) {
            pause(FOREGROUND_STEP_MS)
            waited += FOREGROUND_STEP_MS
        }
    }

    /**
     * Écran « Arrêter la sonnerie » en superposition : mêmes conditions que la carte
     * ([decide] → OVERLAY). Sinon la notification « Arrêter la sonnerie » reste.
     */
    fun ringOverlay(s: Screen): Boolean =
        !s.mustDefer && s.interactive && !s.keyguardLocked && s.canOverlay && s.serviceForeground && s.foregroundKnown &&
            !s.overlayWouldCoverEmergencyUi

    /**
     * La notification de sonnerie peut-elle ouvrir l'écran « Arrêter » par-dessus
     * l'écran verrouillé ? Seulement écran ÉTEINT au lancement (rien n'est alors
     * visible dessous), service au premier plan, rien d'urgent en cours.
     */
    fun ringFullScreen(s: Screen): Boolean =
        !s.mustDefer && !s.interactive && s.serviceForeground && s.canFullScreen

    /** Après le bouton « 112 » : plus rien n'est posé pendant cette durée (prolongée par un appel). */
    const val EMERGENCY_HOLD_MS = 2 * 60_000L

    /**
     * Retenue après le bouton « 112 » de la carte ou de l'écran « Arrêter » : active
     * pendant [EMERGENCY_HOLD_MS] après l'appui, et tant qu'un appel dure, puis
     * [EMERGENCY_HOLD_MS] après le dernier instant où un appel était vu.
     */
    fun emergencyHold(pressedElapsed: Long?, lastCallSeenElapsed: Long?, nowElapsed: Long): Boolean {
        if (pressedElapsed == null) return false
        val since = maxOf(pressedElapsed, lastCallSeenElapsed ?: pressedElapsed)
        return nowElapsed - since in 0 until EMERGENCY_HOLD_MS
    }

    /** Repères de la retenue « urgence » : instant d'armement et dernier instant d'urgence vu. */
    data class HoldMarks(val pressedElapsed: Long?, val lastSeenElapsed: Long?)

    /**
     * Mise à jour des repères de la retenue à chaque lecture de l'état : elle s'arme
     * AUSSI quand le composeur / l'appel d'urgence est au premier plan (sonde), même
     * s'il a été ouvert sans les boutons du lot ; un appel en cours la prolonge une
     * fois armée. Ensuite, [emergencyHold] la tient [EMERGENCY_HOLD_MS].
     */
    fun holdMarks(marks: HoldMarks, emergencyInFront: Boolean, inCall: Boolean, nowElapsed: Long): HoldMarks = when {
        emergencyInFront -> HoldMarks(marks.pressedElapsed ?: nowElapsed, nowElapsed)
        marks.pressedElapsed != null && inCall -> marks.copy(lastSeenElapsed = nowElapsed)
        else -> marks
    }

    /** Une retenue « urgence », armée, prolongée et lue depuis plusieurs fils ([holdMarks], [emergencyHold]). */
    class EmergencyHold {
        private var marks = HoldMarks(null, null)

        /** Bouton 112 touché. */
        @Synchronized fun press(nowElapsed: Long) { marks = HoldMarks(nowElapsed, null) }

        /** État du téléphone relu. */
        @Synchronized fun see(emergencyInFront: Boolean, inCall: Boolean, nowElapsed: Long) {
            marks = holdMarks(marks, emergencyInFront, inCall, nowElapsed)
        }

        @Synchronized fun active(nowElapsed: Long): Boolean =
            emergencyHold(marks.pressedElapsed, marks.lastSeenElapsed, nowElapsed)

        @Synchronized fun clear() { marks = HoldMarks(null, null) }
    }

    /** Étapes du bouton « Appel d'urgence 112 », dans l'ordre où elles s'exécutent. */
    enum class EmergencyStep { STOP_RING, STOP_CHIME, HOLD, HIDE_SCREENS, OPEN_DIALER }

    /**
     * Règle n° 3 : la sonnerie et le son court d'un message ([chiming]) sont coupés
     * IMMÉDIATEMENT, AVANT l'ouverture du composeur
     * (jamais d'alarme à plein volume pendant un appel d'urgence) ; la retenue est armée
     * et les écrans retirés avant que le composeur ne s'ouvre.
     */
    fun emergencyPlan(ringing: Boolean, chiming: Boolean = false): List<EmergencyStep> = buildList {
        if (ringing) add(EmergencyStep.STOP_RING)
        if (chiming) add(EmergencyStep.STOP_CHIME)
        add(EmergencyStep.HOLD)
        add(EmergencyStep.HIDE_SCREENS)
        add(EmergencyStep.OPEN_DIALER)
    }

    /**
     * La sonnerie doit-elle céder (refus au lancement, arrêt en cours) ? Composeur ou écran
     * d'appel au premier plan, ou retenue « urgence » active.
     */
    fun ringMustYield(emergencyInFront: Boolean, emergencyHold: Boolean): Boolean = emergencyInFront || emergencyHold

    /** Raison rapportée au parent quand le 112 coupe la sonnerie : c'est l'enfant qui l'a arrêtée. */
    val EMERGENCY_RING_STOP: RingStop get() = RingStop.CHILD_BUTTON

    /**
     * L'écran plein écran d'un message est affiché SUR l'écran verrouillé : le texte
     * n'y est pas montré (confidentialité) ; « Déverrouille pour le lire ».
     */
    fun hideTextWhenLocked(keyguardLocked: Boolean): Boolean = keyguardLocked

    /**
     * Accusé né pendant une coupure de la supervision visible (invariant (b)) : jeté,
     * jamais mis en file ; et rien n'est envoyé tant qu'elle n'est pas visible.
     */
    fun receiptAllowed(supervisionVisible: Boolean): Boolean = supervisionVisible

    /** Code de résultat d'un message Important, sans le son ([withSound]) ; null = non affichable. */
    fun messageResultCode(d: Display): String? = when (d) {
        Display.DEFER -> MESSAGE_WAITING
        Display.OVERLAY, Display.FULL_SCREEN -> MESSAGE_FULLSCREEN
        Display.PRIORITY_NOTIFICATION -> MESSAGE_PRIORITY_NOTIFICATION
        Display.NONE -> null
    }

    /**
     * Carte « message Important » à l'écran : superposition de type message, ou écran plein
     * écran ouvert sur un message ([activityShowing] = son id ; [ringMarker] = écran de sonnerie).
     * Lue par la mise à jour automatique (LOT 19b), qui n'installe pas pendant ce temps.
     */
    fun importantCardShown(overlayMessage: Boolean, activityShowing: String?, ringMarker: String): Boolean =
        overlayMessage || (activityShowing != null && activityShowing != ringMarker)

    const val MESSAGE_FULLSCREEN = "message_fullscreen"
    const val MESSAGE_WAITING = "message_waiting"
    const val MESSAGE_PRIORITY_NOTIFICATION = "message_priority_notification"
    const val RING_STOPPED = "ring_stopped"
    const val RING_NOT_RINGING = "ring_not_ringing"
    /** Message Important montré en simple notification : file sécurisée indisponible (pas de « J'ai lu »). */
    const val MESSAGE_NOTIFICATION_FALLBACK = "message_notification_fallback"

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

    /** 15 secondes (5 minutes jusqu'au 27/12/2026 ; délai choisi par le parent : seule une rafale est tue). */
    const val CHIME_MIN_INTERVAL_MS = 15_000L
    const val CHIME_MAX_MS = 4_000L
    /** Durée du bip de secours, quand le son de notification du téléphone ne peut pas être joué. */
    const val CHIME_BEEP_MS = 600
    /** Part du volume d'alarme maximal sous laquelle le son court ne s'entendrait pas assez. */
    const val CHIME_VOLUME_PERCENT = 60

    /**
     * Volume d'alarme à régler le temps du son court (27/12/2026 : « Avec son » rapporté joué,
     * mais inaudible sur un téléphone au volume d'alarme très bas). null : le volume actuel
     * suffit, rien n'est changé.
     */
    fun chimeVolume(current: Int, max: Int): Int? {
        if (max <= 0) return null
        val wanted = (max * CHIME_VOLUME_PERCENT + 99) / 100
        return wanted.takeIf { current < it }
    }

    /**
     * Après le son court : remettre le volume d'avant ? Oui s'il est resté celui que le son a
     * réglé ; changé entre-temps (par l'enfant, par une sonnerie), il est respecté.
     */
    fun chimeVolumeRestore(saved: Int, raised: Int, current: Int): Boolean = current == raised && saved != raised

    /**
     * Le message Important peut-il sonner ? Jamais pendant un appel, jamais quand
     * « Ne pas déranger » coupe les alarmes (réglage jamais modifié), et au plus un
     * son toutes les [CHIME_MIN_INTERVAL_MS] ([chimeSpaced]).
     */
    fun chimeAllowed(lastChimeElapsed: Long?, nowElapsed: Long, audioMode: Int, interruptionFilter: Int, priorityCategories: Int?): Boolean =
        !RingPolicy.callInProgress(audioMode) &&
            !RingPolicy.blockedByDoNotDisturb(interruptionFilter, priorityCategories) &&
            chimeSpaced(lastChimeElapsed, nowElapsed)

    /** Dernier son il y a [CHIME_MIN_INTERVAL_MS] ou plus (horloge monotone ; null = jamais sonné). */
    fun chimeSpaced(lastChimeElapsed: Long?, nowElapsed: Long): Boolean {
        if (lastChimeElapsed == null) return true
        val since = nowElapsed - lastChimeElapsed
        return since < 0 || since >= CHIME_MIN_INTERVAL_MS   // < 0 : redémarrage, horloge repartie de zéro
    }

    /**
     * LOT 36 — Dernier son d'un message, en grand ou en petit : UN seul compteur. Il est pris dès
     * la décision, au nom du message : le son part un peu après, sur un autre fil, et deux
     * messages reçus coup sur coup ne sonnent pas tous les deux.
     */
    class ChimeCounter {
        private var last: Pair<String, Long>? = null

        /** Dernier son, vu du message [id] : ce qu'il a pris lui-même ne le bloque pas. */
        @Synchronized fun lastFor(id: String): Long? = last?.takeIf { it.first != id }?.second

        @Synchronized fun take(id: String, nowElapsed: Long) { last = id to nowElapsed }
    }

    // --- Messages Importants en attente (pas encore lus) -------------------------

    /** [sound] : choix du parent, gardé pour qu'un message affiché plus tard respecte « Sans son ». */
    data class Pending(val id: String, val text: String, val receivedWallMs: Long, val sound: Boolean? = null)

    const val QUEUE_MAX = 5
    const val QUEUE_MAX_AGE_MS = 24 * 60 * 60_000L

    fun queue(json: String?, nowWall: Long): List<Pending> {
        val arr = runCatching { JSONArray(json ?: return emptyList()) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val at = o.optLong("at", 0L)
            if (nowWall - at > QUEUE_MAX_AGE_MS) return@mapNotNull null
            Pending(id, o.optString("text"), at, soundOf(o))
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
        // put(…, null) n'écrit rien : pas de champ quand le parent n'a rien dit du son.
        list.forEach { put(JSONObject().put("id", it.id).put("text", it.text).put("at", it.receivedWallMs).put("sound", it.sound)) }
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
        OTHER("other"),
    }

    /**
     * Suivi PUR de la sonnerie en cours, utilisé tel quel par RingController : qui
     * sonne (commande d'origine), et ce que fait chaque arrêt.
     */
    class RingTracker {
        data class Session(val commandId: String?, val startedElapsed: Long)

        var session: Session? = null
            private set

        /** Nouvelle sonnerie ; rend le plan d'arrêt de celle qu'elle remplace (raison « autre »), ou null. */
        fun begin(commandId: String?, nowElapsed: Long): StopPlan? {
            val replaced = session?.let { ringStopPlan(RingStop.OTHER, it.commandId) }
            session = Session(commandId, nowElapsed)
            return replaced
        }

        /**
         * Arrêt pour [reason]. Rend TOUJOURS un plan (volume rétabli même sans session :
         * volume mémorisé d'un processus précédent) ; [StopPlan.receipt] et
         * [StopPlan.wasRinging] seulement si une sonnerie était en cours. Idempotent.
         */
        fun end(reason: RingStop): StopPlan {
            val s = session
            session = null
            return if (s == null) StopPlan(restoreVolume = true, cancelVibration = true, removeScreens = true, receipt = null, commandId = null, wasRinging = false)
            else ringStopPlan(reason, s.commandId)
        }
    }

    /** Ce que fait l'arrêt d'une sonnerie, quelle qu'en soit la raison. */
    data class StopPlan(
        val restoreVolume: Boolean,
        val cancelVibration: Boolean,
        val removeScreens: Boolean,
        /** Raison rapportée au parent (null : rien à rapporter). */
        val receipt: String?,
        val commandId: String? = null,
        val wasRinging: Boolean = true,
    )

    /**
     * Plan d'arrêt : le volume d'alarme est TOUJOURS rétabli, la vibration coupée et
     * l'écran « Arrêter la sonnerie » retiré ; l'accusé (raison) part au parent si la
     * sonnerie venait d'une commande connue.
     */
    fun ringStopPlan(reason: RingStop, commandId: String?): StopPlan =
        StopPlan(restoreVolume = true, cancelVibration = true, removeScreens = true, receipt = commandId?.let { reason.wire }, commandId = commandId)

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

    /** Codes de résultat du LOT 19 (connus de la console), sans le son ajouté par [withSound]. */
    val RESULT_CODES = setOf(
        MESSAGE_FULLSCREEN, MESSAGE_WAITING, MESSAGE_PRIORITY_NOTIFICATION, RING_STOPPED, RING_NOT_RINGING,
        MESSAGE_NOTIFICATION_FALLBACK,
        CommandPolicy.MESSAGE_SHOWN, CommandPolicy.NOTIFICATIONS_OFF,
    )
}
