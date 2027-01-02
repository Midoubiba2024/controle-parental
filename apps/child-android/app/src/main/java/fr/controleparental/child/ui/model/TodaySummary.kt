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
 *    jour ([TodayStatus]) : sinon la fleur reste à sa place, sans chiffre supposé ;
 *  - la prochaine pause est le début de la prochaine « pause du soir » d'aujourd'hui.
 */
object TodaySummary {

    /** Au-delà, le calcul du moteur est jugé trop ancien pour être affiché. */
    const val FRESH_MS = 5 * 60_000L

    /**
     * L'écran relit l'heure toutes les 20 s, le moteur calcule toutes les 15 s : un calcul peut donc
     * être un peu PLUS RÉCENT que l'heure de l'écran. Il reste valable (sinon le temps restant
     * disparaissait et revenait sans arrêt). Au-delà, l'heure du téléphone a été reculée.
     */
    const val CLOCK_LAG_MS = 60_000L

    // Une publication (15 s) ou une lecture de l’écran (20 s), avec une petite marge.
    // Les deux horloges peuvent se devancer, mais un verdict ne dure pas les 5 min de l’anneau.
    private const val PLAY_LAG_MS = 25_000L

    private fun currentPlay(snapshot: TodayStatus.Snapshot, nowMs: Long, minute: Int): TodayStatus.Play? {
        val play = snapshot.play ?: return null
        val age = nowMs - snapshot.atWallMs
        if (age !in -PLAY_LAG_MS..PLAY_LAG_MS) return null
        // Une seule frontière de minute est possible. Seul un ancien verdict peut la franchir.
        // On utilise exclusivement les échéances annoncées par le moteur.
        val d = play.decision
        if (d.pauseEndMs != null) return play.takeIf { nowMs < d.pauseEndMs }
        if (age > 0 && snapshot.atWallMs / 60_000L != nowMs / 60_000L) {
            val change = if (d.blocked) d.untilMinuteOfDay ?: d.pauseEndMinute else d.scheduleStartMinuteOfDay
            if (change == minute) return null
        }
        return play
    }

    fun of(rules: RuleSet?, snapshot: TodayStatus.Snapshot?, nowMs: Long, zone: ZoneId): TodayUi {
        val local = Instant.ofEpochMilli(nowMs).atZone(zone)
        val dow = local.dayOfWeek.value % 7
        val minute = local.hour * 60 + local.minute
        val dayStart = local.toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()
        val fresh = snapshot != null && snapshot.dayStartMs == dayStart && nowMs - snapshot.atWallMs in -CLOCK_LAG_MS..FRESH_MS
        val limit = if (fresh) snapshot!!.limitMinutes
        else rules?.let { PolicyEngine.effectiveGlobalLimitMinutes(it.forDay(dayStart), dow) }
        val remaining = if (fresh && limit != null) {
            val leftMs = limit * 60_000L - snapshot!!.usedMs
            ((leftMs + 59_999L) / 60_000L).toInt().coerceIn(0, limit)
        } else null
        val earlier = if (remaining == null) 0 else (snapshot!!.earlierMs / 60_000L).toInt()
        val others = if (remaining == null) 0 else ((snapshot!!.othersMs - snapshot.earlierMs) / 60_000L).toInt()
        val effective = rules?.forVacation(local.toLocalDate().toString())
        val replaced = effective?.evening?.takeIf { nowMs < it.endMs }?.windowId
        return TodayUi(
            localTime = local.toLocalDateTime(),
            needsChoice = fresh && snapshot!!.needsChoice,
            apps = if (fresh) snapshot!!.apps else emptyList(),
            play = if (fresh && rules != null) currentPlay(snapshot!!, nowMs, minute) else null,
            bedtime = nextPause(effective, dow, 12 * 60 - 1),
            limitMinutes = limit, remainingMinutes = remaining, nextPauseMinuteOfDay = nextPause(effective, dow, minute, replaced),
            otherDevicesMinutes = others.takeIf { it > 0 }, earlierMinutes = earlier.takeIf { it > 0 },
            finishPraise = rules?.policy?.finishPraise ?: true,
        )
    }

    /** Début de la prochaine « pause du soir » aujourd'hui (après [minute]), ou null. */
    fun nextPause(rules: RuleSet?, dow: Int, minute: Int, replaced: String? = null): Int? =
        rules?.schedules.orEmpty()
            .filter { it.kind == "downtime" }
            .flatMap { it.windows }
            .filter { it.id != replaced && (it.dowMask and (1 shl dow)) != 0 && it.startMinute > minute }
            .minOfOrNull { it.startMinute }

    /**
     * Un geste volontaire quand il reste du temps, jamais une commande. Si le parent a éteint la
     * félicitation, le bouton disparaît aussi : il ne ferait plus rien.
     */
    fun canFinish(today: TodayUi): Boolean {
        if (!today.finishPraise) return false
        val decision = today.play?.decision
        if (decision == null) return (today.remainingMinutes ?: 0) > 0
        return !decision.blocked && (decision.remainingMs ?: 0L) > 0L
    }

    /** Part du temps restant (0..1) pour l'anneau. */
    fun ringFraction(today: TodayUi): Float? {
        val limit = today.limitMinutes ?: return null
        val left = today.remainingMinutes ?: return null
        if (limit <= 0) return 0f
        return (left.toFloat() / limit).coerceIn(0f, 1f)
    }
}
