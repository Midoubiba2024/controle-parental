package fr.controleparental.child.service

/**
 * LOT 13d — Règles PURES de démarrage du service de supervision au premier plan,
 * d'Android 8 à 15 (matrice complète : docs/15-LOT13-FIABILITE.md).
 *
 * Type retenu : `specialUse` (supervision parentale continue, app distribuée hors
 * Play Store). Contrairement à `dataSync`, il peut être démarré depuis
 * BOOT_COMPLETED sous Android 15 et n'a pas de limite de 6 h par 24 h. Le type
 * `location` est ESSAYÉ EN PREMIER dès que la permission de position est accordée
 * (S5) : c'est Android qui décide, exemptions comprises. Le type obtenu ne suffit
 * pas toujours à donner la position app fermée : voir [locationEffective].
 *
 * Les constantes reprennent android.content.pm.ServiceInfo (vérifié par test).
 */
object FgsPolicy {

    const val TYPE_NONE = 0
    const val TYPE_LOCATION = 0x00000008
    const val TYPE_SPECIAL_USE = 0x40000000

    /** D'où vient la demande de démarrage. */
    enum class Origin(val wire: String) {
        /** L'app est ouverte à l'écran. */
        APP("app"),
        /** Redémarrage du téléphone (BOOT_COMPLETED). */
        BOOT("boot"),
        /** Mise à jour de l'app (MY_PACKAGE_REPLACED). */
        UPDATE("update"),
        /** Tâche périodique de surveillance (WorkManager). */
        WATCHDOG("watchdog"),
        /** Relance par le système (START_STICKY, intention nulle). */
        SYSTEM_RESTART("restart");

        companion object {
            fun fromWire(wire: String?): Origin = entries.firstOrNull { it.wire == wire } ?: SYSTEM_RESTART
        }
    }

    /**
     * Origine retenue pour un démarrage : « app ouverte » dès que l'app est à
     * l'écran au moment du démarrage, quel que soit le demandeur (surveillance,
     * relance système…) ; sinon celle que porte la demande — mais JAMAIS « app »
     * quand l'app n'est pas à l'écran (tour 3, T6) : sous Android 11 à 13, l'accès à
     * la position serait déclaré effectif alors qu'Android ne l'a pas accordé
     * (démarrage demandé à la fin d'un appairage, écran quitté entre-temps).
     */
    fun originFor(appOnScreen: Boolean, wire: String?): Origin {
        if (appOnScreen) return Origin.APP
        val asked = Origin.fromWire(wire)
        return if (asked == Origin.APP) Origin.SYSTEM_RESTART else asked
    }

    /** Texte de la notification « supervision arrêtée » (tour 3, T3). */
    enum class StoppedNotice {
        /** L'administrateur de l'appareil est actif : les parents peuvent encore verrouiller. */
        CAN_LOCK,
        /** Sans administrateur (ou état illisible) : aucune promesse de verrouillage. */
        DEFAULT,
    }

    /**
     * La notification ne promet « tes parents peuvent encore verrouiller » que si
     * l'administrateur de l'appareil est RÉELLEMENT actif ([canLock] vrai) ; état
     * illisible (null) → pas de promesse.
     */
    fun stoppedNotice(canLock: Boolean?): StoppedNotice =
        if (canLock == true) StoppedNotice.CAN_LOCK else StoppedNotice.DEFAULT

    /**
     * Types à essayer, DANS L'ORDRE, pour `startForeground`. Le premier accepté
     * gagne ; le dernier (sans `location`) n'a aucune condition préalable : le
     * service ne tombe jamais à cause de la localisation.
     *
     * S5 — `location` est essayé EN PREMIER dès que la permission est accordée,
     * même app fermée (redémarrage, mise à jour, relance) : on ne présume pas du
     * refus, Android connaît des exemptions que l'app ne voit pas (position
     * « toujours », propriétaire de l'appareil, délai de grâce après la fermeture
     * de l'app…). Sous Android 14+, un refus est une SecurityException, rattrapée
     * par le service, qui passe à l'essai suivant.
     */
    fun typeAttempts(sdk: Int, hasLocationPermission: Boolean): List<Int> {
        // Avant Android 10 : pas de type de service.
        if (sdk < 29) return listOf(TYPE_NONE)
        // Android 10 à 13 : `specialUse` n'existe pas encore (type facultatif).
        val base = if (sdk >= 34) TYPE_SPECIAL_USE else TYPE_NONE
        return if (hasLocationPermission) listOf(base or TYPE_LOCATION, base) else listOf(base)
    }

    /**
     * S5 — Le service a-t-il un accès EFFECTIF à la position, même app fermée ?
     *
     * [obtainedType] : type réellement obtenu (`Service.getForegroundServiceType()`).
     * [origin] : `APP` si l'app était à l'écran au démarrage ([originFor]).
     * [wasEffective] : accès déjà acquis pendant cette vie du service (Android le
     * garde tant que le service tourne ; une relance en arrière-plan ne le retire pas).
     *
     *  * Android 8–9 : pas de position « en arrière-plan » distincte : la permission suffit.
     *  * Position « toujours autorisée » : accès dans tous les cas.
     *  * Android 10 : le type `location` donne l'accès, d'où que vienne le démarrage.
     *  * Android 11–13 : le type `location` est ACCEPTÉ même démarré en arrière-plan,
     *    mais SANS accès « pendant l'utilisation », sauf exemption : app à l'écran
     *    au démarrage, ou app propriétaire de l'appareil (mode Renforcé).
     *  * Android 14+ : sans accès possible, `startForeground(location)` lève une
     *    SecurityException ; le type obtenu suffit donc.
     */
    fun locationEffective(
        sdk: Int,
        obtainedType: Int,
        origin: Origin,
        deviceOwner: Boolean,
        hasLocationPermission: Boolean,
        hasBackgroundLocation: Boolean,
        wasEffective: Boolean,
    ): Boolean {
        if (!hasLocationPermission) return false
        if (sdk < 29 || hasBackgroundLocation) return true
        if ((obtainedType and TYPE_LOCATION) == 0) return false
        if (sdk == 29 || sdk >= 34) return true
        return wasEffective || origin == Origin.APP || deviceOwner
    }

    /**
     * Android accepte-t-il de démarrer le service alors que l'app n'est PAS à
     * l'écran ? Sert à expliquer à l'enfant et au parent si la relance
     * automatique est fiable (écran des autorisations) ; le code essaie toujours
     * et traite le refus.
     *
     * Android 12+ (API 31) refuse un démarrage en arrière-plan sauf exemption :
     * redémarrage / mise à jour, app propriétaire de l'appareil, batterie « sans
     * restriction », ou autorisation « superposition » (sous Android 15, seulement
     * si une fenêtre superposée est affichée à cet instant : on ne compte pas dessus).
     */
    fun backgroundStartAllowed(
        sdk: Int,
        origin: Origin,
        deviceOwner: Boolean,
        batteryUnrestricted: Boolean,
        overlayGranted: Boolean,
    ): Boolean {
        if (sdk < 31) return true
        if (origin == Origin.APP || origin == Origin.BOOT || origin == Origin.UPDATE) return true
        if (deviceOwner || batteryUnrestricted) return true
        return overlayGranted && sdk < 35
    }

    /** La relance automatique (tâche périodique, relance système) est-elle fiable ? */
    fun autoRestartReliable(sdk: Int, deviceOwner: Boolean, batteryUnrestricted: Boolean, overlayGranted: Boolean): Boolean =
        backgroundStartAllowed(sdk, Origin.WATCHDOG, deviceOwner, batteryUnrestricted, overlayGranted)

    /** État du service remonté au parent (device_status.supervision_state). */
    enum class State(val wire: String) {
        ACTIVE("active"),
        /** Android a refusé le démarrage (arrière-plan, type refusé). */
        START_REFUSED("start_refused"),
        /** Arrêté par la limite de durée d'Android (`onTimeout`). */
        TIMED_OUT("timed_out"),
        /** Arrêté pour une autre raison (tué par le système, arrêt forcé…). */
        STOPPED("stopped");

        companion object {
            fun fromWire(wire: String?): State? = entries.firstOrNull { it.wire == wire }
        }
    }

    /**
     * État à retenir après une tentative de relance par la surveillance.
     * [startAccepted] : `startForegroundService` n'a pas levé d'exception ;
     * [foregroundAfterWait] : le service est réellement au premier plan ensuite.
     * Un arrêt déjà expliqué ([previous]) garde sa raison tant qu'il dure.
     */
    fun stateAfterAttempt(startAccepted: Boolean, foregroundAfterWait: Boolean, previous: State?): State = when {
        foregroundAfterWait -> State.ACTIVE
        !startAccepted -> if (previous == State.TIMED_OUT) State.TIMED_OUT else State.START_REFUSED
        previous != null && previous != State.ACTIVE -> previous
        else -> State.STOPPED
    }

    /**
     * Faut-il (re)signaler l'état au parent ? Tout CHANGEMENT part tout de suite ;
     * un arrêt qui dure est rappelé au plus toutes les 6 heures ; « active » n'est
     * jamais rappelé (le relevé horaire complet le porte déjà).
     */
    fun shouldReport(state: State, lastReported: State?, lastReportedAtMs: Long, nowMs: Long): Boolean {
        if (state != lastReported) return state != State.ACTIVE || lastReported != null
        if (state == State.ACTIVE) return false
        return nowMs - lastReportedAtMs >= REMIND_MS || nowMs < lastReportedAtMs
    }

    const val REMIND_MS = 6 * 3_600_000L
}
