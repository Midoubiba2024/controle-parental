package fr.controleparental.child.service

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import fr.controleparental.child.data.ReportPrefs
import fr.controleparental.child.data.ReportRunner
import fr.controleparental.child.data.ReportTrigger
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.NetworkCadence
import fr.controleparental.child.sync.DeviceWakeClient
import java.util.concurrent.TimeUnit

/**
 * Collecte des AGRÉGATS d'observation (LOT 1) + remontée chiffrée, en FILET DE
 * SECOURS du service de supervision (LOT 17) : repli fiable sous Doze (WorkManager).
 * Vérifie aussi, à chaque passage, que le service de supervision tourne
 * (SupervisionWatchdog, LOT 13d).
 */
class MetricsWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val store = SupervisionStore(applicationContext)
        if (!store.isEnrolled) return Result.success()
        // LOT 13d — service mort ? On tente de le relancer ; à défaut, la surveillance
        // prévient l'enfant et le parent et relève les commandes en repli (c'est le
        // « repli WorkManager » annoncé depuis le LOT 2 : docs/06, docs/15).
        runCatching { SupervisionWatchdog.ensure(applicationContext) }
        // Lot B1 : si le réveil instantané n'est pas encore actif (ex. réseau coupé au
        // démarrage ou à l'appairage), on retente son enregistrement à chaque passage horaire.
        if (DeviceWakeClient.status(applicationContext) !is DeviceWakeClient.WakeStatus.Active) {
            runCatching { DeviceWakeClient.register(applicationContext) }
        }
        // LOT 17 — le relevé est fait par le SERVICE de supervision, à la fréquence
        // choisie par le parent (1 à 240 min ; WorkManager ne descend pas sous
        // 15 min). Cette tâche horaire n'est plus qu'un FILET DE SECOURS : elle ne
        // relève que si aucun relevé n'est parti depuis la fréquence choisie (service
        // arrêté, tué par le système…). Demande ponctuelle (événement, service
        // arrêté) : relevé sans attendre.
        val requested = ReportTrigger.Reason.fromWire(inputData.getString(KEY_REASON))
        val deviceId = store.load()?.deviceId
        if (requested == null) {
            val prefs = ReportPrefs(applicationContext).snapshot(deviceId)
            val due = NetworkCadence.fallbackShouldReport(
                System.currentTimeMillis(), prefs.lastSentAtMs, NetworkCadence.reportIntervalMs(prefs.intervalMin),
            )
            if (!due) {
                // Constat de visibilité quand même (coupures enregistrées, LOT 12b).
                runCatching { store.observeSupervision(SupervisionService.supervisionVisible(applicationContext)) }
                return Result.success()
            }
        }
        // Invariant de transparence (LOT 12b) : aucune collecte sans notification de
        // supervision visible (vérifié par ReportRunner, période exclue ensuite).
        val report = ReportRunner.run(applicationContext, requested ?: ReportTrigger.Reason.FALLBACK)
        // Les remontées sont idempotentes (upsert on_conflict pour usage_daily/
        // app_inventory/device_status), donc un rejeu ne crée pas de doublon.
        // MAIS on ne rejoue que sur erreurs TRANSITOIRES (réseau, 5xx,
        // 408/429) : une erreur PERMANENTE (4xx RLS, CHECK violé) ne se résoudra
        // jamais d'elle-même → rejouer indéfiniment gaspillerait batterie/réseau.
        return when {
            report.outcome != ReportRunner.Outcome.FAILED -> Result.success()
            report.errors.any { isTransient(it) } -> Result.retry()
            else -> Result.failure()   // erreurs permanentes : on arrête ce cycle
        }
    }

    companion object {
        private const val PERIODIC = "metrics_periodic"
        private const val ONESHOT = "metrics_oneshot"
        private const val KEY_REASON = "reason"

        /**
         * Une erreur de remontée est-elle TRANSITOIRE (donc rejouable) ?
         * Codes du type "usage:http_503", "status:http_0" (réseau), "inventory:refresh_…".
         * http_0 = exception réseau ; 408/429/5xx = transitoire ; 4xx = permanent.
         * Un code non reconnu (ni http_…) est traité comme transitoire par prudence.
         */
        fun isTransient(err: String): Boolean {
            val m = Regex("http_(\\d+)").find(err) ?: return true
            val code = m.groupValues[1].toIntOrNull() ?: return true
            return code == 0 || code == 408 || code == 429 || code >= 500
        }

        private val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        /**
         * Planifie le FILET DE SECOURS horaire (LOT 17). Le premier relevé et les
         * suivants sont faits par le service lui-même (démarrage, fréquence choisie).
         */
        fun schedule(context: Context) {
            val periodic = PeriodicWorkRequestBuilder<MetricsWorker>(1, TimeUnit.HOURS)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                PERIODIC, ExistingPeriodicWorkPolicy.KEEP, periodic,
            )
        }

        /** Désenrôlement : annule toute collecte planifiée (périodique et ponctuelle). */
        fun cancel(context: Context) {
            val wm = WorkManager.getInstance(context)
            wm.cancelUniqueWork(PERIODIC)
            wm.cancelUniqueWork(ONESHOT)
        }

        /**
         * Relevé unique immédiat, quand le service de supervision ne tourne pas (un
         * événement ne doit pas attendre le filet horaire). Sans notification de
         * supervision visible, rien n'est collecté (ReportRunner).
         */
        fun runNow(context: Context, reason: ReportTrigger.Reason) {
            val oneShot = OneTimeWorkRequestBuilder<MetricsWorker>()
                .setConstraints(constraints)
                .setInputData(workDataOf(KEY_REASON to reason.wire))
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                ONESHOT, ExistingWorkPolicy.REPLACE, oneShot,
            )
        }
    }
}
