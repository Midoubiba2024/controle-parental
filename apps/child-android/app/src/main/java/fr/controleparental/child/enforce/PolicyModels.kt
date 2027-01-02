package fr.controleparental.child.enforce

/**
 * LOT 2 — Modèles de RÈGLES D'ACCÈS côté appareil (miroir des tables Supabase).
 * Uniquement des réglages (limites, blocages, plannings, bonus) — jamais de
 * contenu. Tout est également visible par l'enfant (écran « mes données »).
 */

data class AccessPolicyData(
    val enforcementMode: String,          // "standard" | "reinforced"
    val dailyLimitMinutes: Int?,          // limite globale par défaut (null = aucune)
    val graceEnabled: Boolean,
    val graceMinutes: Int,
    val graceUsesPerDay: Int,
    val blockNewApps: Boolean,
    val maxContentRating: String?,
    val lockSystemSettings: Boolean,
    val vacationFrom: String?,            // YYYY-MM-DD
    val vacationUntil: String?,           // YYYY-MM-DD
    /** Mode vacances : le coucher reste en vigueur, les autres plannings sont suspendus. */
    val vacationKeepBedtime: Boolean = true,
    /** Lot B5 : alerte quotidienne réseaux sociaux et vidéo (minutes, sans blocage ; null = désactivée). */
    val socialVideoAlertMinutes: Int? = 60,
    /** « Bravo ! » quand l'enfant s'arrête avant la fin : choix du parent, sans effet sur la décision. */
    val finishPraise: Boolean = true,
)

data class AppRuleData(
    val targetType: String,               // "package" | "category"
    val targetValue: String,
    val action: String,                   // "block" | "allow" | "limit" | "always_allow"
    val dailyLimitMinutes: Int?,
    /** Explication facultative, sans effet sur la décision. */
    val parentNote: String? = null,
)

data class ScheduleWindowData(
    val dowMask: Int,                     // bit 0 = dimanche … bit 6 = samedi
    val startMinute: Int,                 // minutes depuis minuit local
    val endMinute: Int,                   // end <= start ⇒ franchit minuit
    val id: String = "",
)

data class ScheduleData(
    val id: String,
    val kind: String,                     // "downtime" | "allowed" | "blocked" | "school"
    val windows: List<ScheduleWindowData>,
)

data class TimeGrantData(
    val bonusMinutes: Int,
    // null = bonus « pour tout » : repousse TOUTES les limites du jour (jour,
    // catégories, applis). Sinon : repousse toutes les limites qui s'appliquent à
    // CE paquet (la sienne, celle de sa catégorie et celle du jour).
    val scopePackage: String?,
    // Instant d'octroi (epoch ms), null si inconnu (ancien cache).
    val createdAtMs: Long? = null,
    /**
     * Application que les parents ont autorisée « pour aujourd'hui seulement » (0099) :
     * [bonusMinutes] = 0. La règle durable de l'appli reprend le lendemain, même hors ligne.
     */
    val allowPackage: String? = null,
)

/** Une seule fenêtre allégée sur un intervalle absolu, même sans réseau. */
data class EveningException(
    val windowId: String,
    val startMs: Long,
    val endMs: Long,
    val zone: java.time.ZoneId,
    val note: String?,
) {
    fun applies(id: String, instant: Long?) =
        id == windowId && instant != null && instant >= startMs && instant < endMs
}

/** Jeu complet de règles applicables à un enfant/appareil, à un instant donné. */
data class RuleSet(
    val policy: AccessPolicyData?,
    val weekdayLimits: Map<Int, Int>,     // dow (0..6) -> minutes (surcharge du défaut)
    val appRules: List<AppRuleData>,
    val schedules: List<ScheduleData>,    // seulement ceux assignés ET activés
    val grantsToday: List<TimeGrantData>,
    val evening: EveningException? = null,
) {
    /**
     * Règles valables pour le jour commençant à [dayStartMs] : un bonus accordé
     * AVANT ce jour ne compte plus (téléphone resté hors ligne à minuit : le cache
     * contient encore les bonus de la veille). Une appli autorisée pour la journée
     * remplace sa règle par « Autoriser » : elle reste soumise aux horaires et à la
     * limite du jour, comme une appli débloquée pour de bon.
     */
    fun forDay(dayStartMs: Long): RuleSet {
        val today = grantsToday.filter { it.createdAtMs == null || it.createdAtMs >= dayStartMs }
        val allowed = today.mapNotNullTo(LinkedHashSet()) { it.allowPackage }
        if (today.size == grantsToday.size && allowed.isEmpty()) return this
        return copy(
            grantsToday = today,
            appRules = if (allowed.isEmpty()) appRules
            else appRules.filterNot { it.targetType == "package" && it.targetValue in allowed } +
                allowed.map { AppRuleData("package", it, "allow", null) },
        )
    }

    /** Plannings en vigueur le jour local [day] (AAAA-MM-JJ) : le mode vacances les suspend, sauf le coucher si les parents le gardent. */
    fun forVacation(day: String): RuleSet {
        val from = policy?.vacationFrom ?: return this
        val until = policy.vacationUntil ?: return this
        if (day < from || day > until) return this
        return copy(schedules = if (policy.vacationKeepBedtime) schedules.filter { it.kind == "downtime" } else emptyList())
    }

    companion object {
        val EMPTY = RuleSet(null, emptyMap(), emptyList(), emptyList(), emptyList())
    }
}

/** Motif d'une décision de blocage (affiché à l'enfant — transparence). */
enum class BlockReason {
    ALLOWED,
    EMERGENCY_EXEMPT,
    ALWAYS_ALLOWED,
    /**
     * Essentiel (lanceur tiers choisi comme accueil) : exempté, sauf blocage
     * explicite et validation des nouvelles applis.
     */
    SYSTEM_EXEMPT,
    PAUSED,
    SCHEDULE_DOWNTIME,
    SCHEDULE_BLOCKED,
    OUTSIDE_ALLOWED_WINDOW,
    SCHOOL_MODE,
    BLOCK_APP,
    BLOCK_CATEGORY,
    NEW_APP_PENDING,
    LIMIT_APP,
    LIMIT_CATEGORY,
    LIMIT_GLOBAL,
}

/**
 * Délai de grâce (V6) vu par le moteur, pour l'appli évaluée : [active] = un
 * « encore X minutes » pris sur CETTE appli est en cours ; [usesToday] = nombre de
 * prolongations déjà prises aujourd'hui (toutes applis) ; [reason] = limite pour
 * laquelle elle a été prise (information seulement : le moteur lève toutes les
 * limites atteintes non nulles de l'appli). Voir [GraceState.input].
 */
data class GraceInput(val active: Boolean, val usesToday: Int, val reason: BlockReason? = null) {
    companion object {
        val NONE = GraceInput(false, 0)
    }
}

/**
 * Décision du moteur (pur JVM, testable). Le message montré à l'enfant (court,
 * jamais culpabilisant) est dérivé du [reason] côté Android, depuis les
 * ressources traduites : voir BlockOverlay.messageRes (LOT 9 — i18n).
 *
 * Détails utiles à l'écran de pause et aux avertissements (LOT 13a) :
 *  - [untilMinuteOfDay] : pour un motif d'horaire, minute locale (0..1439) où le
 *    créneau se termine, si elle est connue dans les 24 h ET qu'aucun autre motif
 *    (catégorie bloquée, appli en attente, limite) ne bloquera encore l'appli à
 *    ce moment-là — sinon null : on ne promet pas une reprise qui n'aura pas lieu ;
 *  - [limitMinutes] : pour un motif de limite, plafond du jour (bonus compris) ;
 *  - [graceMinutes] : pour un motif de limite, durée de la prolongation que
 *    l'enfant peut encore prendre (null = aucune) ;
 *  - [remainingMs] : appli autorisée — temps restant avant qu'une limite ne la
 *    mette en pause (null = aucune limite ne s'applique) ; [remainingReason] dit
 *    laquelle ;
 *  - [inGrace] : appli autorisée uniquement grâce à une prolongation en cours ;
 *  - [scheduleInMinutes] / [scheduleReason] / [scheduleStartMinuteOfDay] :
 *    horaire imminent (avertissement) et minute locale où il commence.
 */
data class Decision(
    val blocked: Boolean,
    val reason: BlockReason,
    val untilMinuteOfDay: Int? = null,
    val limitMinutes: Int? = null,
    val graceMinutes: Int? = null,
    val remainingMs: Long? = null,
    val remainingReason: BlockReason? = null,
    val inGrace: Boolean = false,
    /** Appli autorisée : un horaire la mettra en pause dans N minutes (≤ 5), sinon null. */
    val scheduleInMinutes: Int? = null,
    val scheduleReason: BlockReason? = null,
    /** Minute locale (0..1439) où commence cet horaire imminent, sinon null. */
    val scheduleStartMinuteOfDay: Int? = null,
    /** La fin d’une commande de pause ne garantit pas la levée des autres règles. */
    val pauseEndMinute: Int? = null,
    /** La commande peut se terminer au milieu de la minute affichée. */
    val pauseEndMs: Long? = null,
) {
    companion object {
        val ALLOW = Decision(false, BlockReason.ALLOWED)
    }
}
