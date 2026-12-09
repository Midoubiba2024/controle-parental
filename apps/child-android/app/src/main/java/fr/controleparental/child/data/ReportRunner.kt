package fr.controleparental.child.data

import android.content.Context
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.service.SupervisionService
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * LOT 17 — Exécute UN relevé complet (usage, inventaire, appels — métadonnées —,
 * état de l'appareil : MetricsCollector), quelle qu'en soit l'origine : fréquence
 * choisie par le parent (service de supervision), filet de secours (tâche
 * WorkManager horaire), événement (autorisation, démarrage, réseau…) ou commande
 * « Actualiser maintenant ». Un seul relevé à la fois dans le processus.
 *
 * Invariant de transparence (LOT 12b) : AUCUNE collecte sans notification de
 * supervision visible ; la période est enregistrée comme coupure et exclue de
 * toute collecte (VisibilityGaps), rien n'est rattrapé. Pour un événement qui le
 * demande ([ReportTrigger.Reason.sendsProtectionsWhenHidden]), seul l'état des
 * protections part alors (ligne réduite, SupervisionSignal), pour que le parent
 * sache pourquoi rien n'arrive.
 */
object ReportRunner {

    enum class Outcome { SENT, REUSED, FAILED, NOT_VISIBLE, NOT_ENROLLED }

    data class Result(val outcome: Outcome, val errors: List<String> = emptyList())

    private val lock = Mutex()

    /** Dernier relevé réussi / dernière tentative (horloge monotone, ce processus). */
    @Volatile var lastSuccessElapsed: Long? = null
        private set
    @Volatile var lastAttemptElapsed: Long? = null
        private set

    val running: Boolean get() = lock.isLocked

    /** Envois sur événement récents (horloge monotone) : plafond de ReportTrigger. */
    private val eventRuns = ArrayList<Pair<ReportTrigger.Reason, Long>>()
    fun eventsInWindow(now: Long, reason: ReportTrigger.Reason): Int = synchronized(eventRuns) {
        eventRuns.removeAll { now - it.second >= ReportTrigger.EVENT_WINDOW_MS || now < it.second }
        ReportTrigger.eventsInWindow(eventRuns, reason, now)
    }

    suspend fun run(context: Context, reason: ReportTrigger.Reason): Result = lock.withLock {
        val app = context.applicationContext ?: context
        val store = SupervisionStore(app)
        if (!store.isEnrolled) return@withLock Result(Outcome.NOT_ENROLLED)
        val deviceId = store.load()?.deviceId ?: return@withLock Result(Outcome.NOT_ENROLLED)
        val now = BootClock.elapsedMs()
        // Deux « Actualiser maintenant » coup sur coup : le relevé qui vient de partir suffit.
        if (ReportTrigger.decide(reason, now, lastSuccessElapsed, lastAttemptElapsed) == ReportTrigger.Decision.REUSE) {
            return@withLock Result(Outcome.REUSED)
        }
        lastAttemptElapsed = now
        if (reason.isEvent) synchronized(eventRuns) { eventRuns += reason to now }
        val visible = SupervisionService.supervisionVisible(app)
        // Coupure OBSERVÉE (ou retour), changement d'heure : enregistrés, puis exclus de
        // la collecte. Constat en échec : AUCUNE collecte (échec FERMÉ) — sans lui, une
        // coupure ou un changement d'heure pourraient laisser passer de l'usage indu.
        val observed = runCatching { store.observeSupervision(visible) }.isSuccess
        if (!visible) {
            if (reason.sendsProtectionsWhenHidden) runCatching { SupervisionSignal.reportProtections(app, store) }
            return@withLock Result(Outcome.NOT_VISIBLE)
        }
        if (!observed) return@withLock Result(Outcome.FAILED, listOf("observe_failed"))
        val report = runCatching { MetricsCollector(app).collectAndUpload(forceStatusRow = reason.forcesStatusRow) }
            .getOrElse { MetricsCollector.Report(errors = listOf("exception:${it.javaClass.simpleName}")) }
        if (report.errors.isEmpty()) {
            lastSuccessElapsed = now
            // Désenrôlé pendant l'envoi : rien n'est noté pour l'ancien appairage.
            if (SupervisionStore.current.value?.deviceId == deviceId) {
                val prefs = ReportPrefs(app)
                runCatching { prefs.recordSent(deviceId, System.currentTimeMillis()) }
                // Accusé au serveur : relevé réussi (même sans nouvelle ligne d'état) et
                // fréquence réellement appliquée (revue N2).
                val minutes = prefs.intervalMin(deviceId)
                if (runCatching { ReportAckClient(store).ack(minutes, report = true) }.getOrDefault(false)) {
                    runCatching { prefs.setAcked(deviceId, minutes) }
                }
            }
            Result(Outcome.SENT)
        } else {
            Result(Outcome.FAILED, report.errors)
        }
    }
}
