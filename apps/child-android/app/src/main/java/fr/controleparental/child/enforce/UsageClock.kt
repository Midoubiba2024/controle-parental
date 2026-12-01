package fr.controleparental.child.enforce

/**
 * LOT 13a (K5) — Bornes du temps compté dans les limites, face à une horloge que
 * l'enfant peut changer. Pur, testable en JVM.
 */
object UsageClock {

    // Plancher du temps compté (appairage, ou minuit si l'horloge est en retard sur
    // l'appairage) : UN SEUL calcul, CollectionWindows.quotaFloor / quotaCountFrom
    // (LOT 13d, T8), appelé directement par EnforcementManager.pump() et rebuild().

    /** Ce que le suivi doit faire à ce passage. */
    enum class Refresh { INCREMENTAL, ROLLOVER, REBUILD }

    /**
     * RECONSTRUIRE (rejeu des événements depuis minuit) au démarrage, à tout
     * changement d'heure ou de fuseau, ou si l'horloge est revenue avant la
     * dernière lecture : le temps du jour n'est jamais remis à zéro sans être
     * recalculé.
     *
     * Un VRAI minuit (jour changé sans saut d'horloge) : simple passage de jour
     * ([ForegroundTracker.rollover]) — l'état observé EN DIRECT (écran éteint
     * avant Android 9, ou quand un constructeur ne signale pas la mise en pause)
     * est conservé ; une reconstruction l'effacerait et compterait la nuit.
     */
    fun refresh(bootstrapped: Boolean, clockChanged: Boolean, now: Long, lastQueryEnd: Long, today: Long, dayStart: Long): Refresh =
        when {
            !bootstrapped || clockChanged || now < lastQueryEnd -> Refresh.REBUILD
            today != dayStart -> Refresh.ROLLOVER
            else -> Refresh.INCREMENTAL
        }
}

/**
 * Détecte un changement d'heure ou de fuseau SANS récepteur de diffusion
 * (ACTION_TIME_CHANGED / ACTION_TIMEZONE_CHANGED peuvent ne pas arriver à un
 * service) : entre deux observations, (heure murale − temps écoulé depuis le
 * démarrage) ne bouge que si l'horloge a été réglée.
 *
 * Bonne réponse à un changement détecté : RECONSTRUIRE le suivi
 * ([ForegroundTracker.reset] puis relecture des événements), jamais
 * [ForegroundTracker.rollover] — un aller-retour de fuseau effacerait l'usage du
 * jour (voir [UsageClock.refresh]). Limite connue : après un réglage MANUEL de
 * l'heure, le système peut décaler l'historique d'usage déjà enregistré, pas nos
 * périodes d'écran de pause (BlockedIntervals) ; elles peuvent alors être
 * rejouées décalées de la valeur du saut, ce jour-là.
 *
 * Non thread-safe : l'appelant sérialise les accès.
 */
class ClockWatch(private val toleranceMs: Long = 5_000L) {

    private var known = false
    private var offset = 0L
    private var zone = ""

    /**
     * true si, depuis l'observation précédente, le fuseau a changé ou si l'heure
     * murale a sauté de plus de [toleranceMs] par rapport au temps écoulé ;
     * false à la première observation. [wallMs] = System.currentTimeMillis(),
     * [elapsedMs] = SystemClock.elapsedRealtime(), [zoneId] = ZoneId.systemDefault().id.
     */
    fun changed(wallMs: Long, elapsedMs: Long, zoneId: String): Boolean {
        val newOffset = wallMs - elapsedMs
        val moved = known && (zoneId != zone || Math.abs(newOffset - offset) > toleranceMs)
        known = true; offset = newOffset; zone = zoneId
        return moved
    }
}
