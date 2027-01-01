package fr.controleparental.child.ui.model

import fr.controleparental.child.enforce.PolicyEngine
import fr.controleparental.child.enforce.RuleSet
import fr.controleparental.child.enforce.TodayStatus
import java.time.Instant
import java.time.ZoneId

/**
 * LOT 16 — Bloc « Aujourd'hui » de l'accueil, d'après les données RÉELLES :
 *  - la limite du jour vient du moteur de règles (bonus compris) ;
 *  - le temps restant n'est donné que si le moteur l'a calculé récemment, le même
 *    jour ([TodayStatus]) : sinon pas d'anneau (jamais de chiffre supposé) ;
 *  - la prochaine pause est le début de la prochaine « pause du soir » d'aujourd'hui.
 */
object TodaySummary {

    /** Au-delà, le calcul du moteur est jugé trop ancien pour être affiché. */
    const val FRESH_MS = 5 * 60_000L

    fun of(rules: RuleSet?, snapshot: TodayStatus.Snapshot?, nowMs: Long, zone: ZoneId): TodayUi {
        val local = Instant.ofEpochMilli(nowMs).atZone(zone)
        val dow = local.dayOfWeek.value % 7
        val minute = local.hour * 60 + local.minute
        val dayStart = local.toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()
        val fresh = snapshot != null && snapshot.dayStartMs == dayStart && nowMs - snapshot.atWallMs in 0..FRESH_MS
        val limit = if (fresh) snapshot!!.limitMinutes
        else rules?.let { PolicyEngine.effectiveGlobalLimitMinutes(it.forDay(dayStart), dow) }
        val remaining = if (fresh && limit != null) {
            val leftMs = limit * 60_000L - snapshot!!.usedMs
            ((leftMs + 59_999L) / 60_000L).toInt().coerceIn(0, limit)
        } else null
        val others = if (remaining == null) 0 else (snapshot!!.othersMs / 60_000L).toInt()
        val effective = rules?.forVacation(local.toLocalDate().toString())
        return TodayUi(
            localTime = local.toLocalDateTime(),
            bedtime = nextPause(effective, dow, 12 * 60 - 1),
            limitMinutes = limit, remainingMinutes = remaining, nextPauseMinuteOfDay = nextPause(effective, dow, minute),
            otherDevicesMinutes = others.takeIf { it > 0 },
        )
    }

    /** Début de la prochaine « pause du soir » aujourd'hui (après [minute]), ou null. */
    fun nextPause(rules: RuleSet?, dow: Int, minute: Int): Int? =
        rules?.schedules.orEmpty()
            .filter { it.kind == "downtime" }
            .flatMap { it.windows }
            .filter { (it.dowMask and (1 shl dow)) != 0 && it.startMinute > minute }
            .minOfOrNull { it.startMinute }

    /** Part du temps restant (0..1) pour l'anneau. */
    fun ringFraction(today: TodayUi): Float? {
        val limit = today.limitMinutes ?: return null
        val left = today.remainingMinutes ?: return null
        if (limit <= 0) return 0f
        return (left.toFloat() / limit).coerceIn(0f, 1f)
    }
}
