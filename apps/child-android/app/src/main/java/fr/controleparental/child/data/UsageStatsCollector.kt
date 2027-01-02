package fr.controleparental.child.data

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.os.Build
import android.os.Process
import fr.controleparental.child.enforce.SystemPackages
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * Lecture du TEMPS D'ÉCRAN via UsageStatsManager, agrégé PAR APP ET PAR JOUR.
 *
 * Minimisation (RGPD art. 5-1-c) : on ne conserve que des agrégats journaliers
 * (durée de premier plan, nombre de lancements, dernier usage) — jamais le
 * détail horodaté des sessions, ni aucun contenu.
 *
 * Le temps passé sur l'écran d'accueil SYSTÈME et l'interface système n'est pas
 * du temps d'écran : il est exclu (SystemExemptions.notScreenTime). Un accueil
 * tiers (choisi par l'enfant) reste compté et visible du parent.
 *
 * La permission PACKAGE_USAGE_STATS est SPÉCIALE : elle n'est pas accordée au
 * runtime mais dans Réglages → « Accès aux données d'usage ».
 */
class UsageStatsCollector(private val context: Context) {

    data class UsageRow(
        val day: String,            // YYYY-MM-DD (fuseau local)
        val packageName: String,
        val appLabel: String?,
        val category: String?,
        val totalForegroundMs: Long,
        val launchCount: Int,
        val lastUsedAt: Long,       // epoch ms
    )

    /** La permission d'accès aux données d'usage est-elle accordée ? */
    fun hasUsageAccess(): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        // unsafeCheckOpNoThrow() n'existe qu'à partir de l'API 29 ; sous API 29
        // (minSdk = 26, soit Android 8–9) il faut utiliser checkOpNoThrow(),
        // sinon NoSuchMethodError au runtime.
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    /**
     * Collecte les agrégats des [daysBack] derniers jours (aujourd'hui inclus),
     * jamais avant [notBefore] (instant d'appairage, LOT 12b ; 0 = sans borne) et
     * HORS des coupures de supervision [gaps] : chaque jour est la somme de ses
     * sous-fenêtres visibles (CollectionWindows.visibleWindows) — rien n'est
     * rattrapé, une coupure sous-estime le jour (échec fermé). Une ligne par
     * (jour, package) réellement utilisé.
     */
    fun collect(
        daysBack: Int = 3,
        notBefore: Long = 0L,
        gaps: List<VisibilityGaps.Gap> = emptyList(),
        clock: ClockRebase.State? = null,
    ): List<UsageRow> {
        if (!hasUsageAccess()) return emptyList()
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val pm = context.packageManager
        val rows = mutableListOf<UsageRow>()
        // LOT 13a : l'écran d'accueil système et l'interface système ne sont pas du
        // temps d'écran (ni remontés au parent, ni comptés dans les limites).
        val notScreenTime = SystemPackages(context).notScreenTime()

        val now = System.currentTimeMillis()
        for (offset in 0 until daysBack) {
            val (dayStart, nextDay, dayLabel) = dayBounds(offset)
            // Lot B7 (§4.2) : heure changée autour de minuit → chaque usage reste dans son jour.
            val day = ClockRebase.dayWindow(dayStart, nextDay, now, clock ?: ClockRebase.State())
            if (day.isEmpty()) continue
            val windows = CollectionWindows.visibleWindows(day.first, day.last + 1, notBefore, gaps)
            if (windows.isEmpty()) continue
            // Agrégation à partir des évènements (durée de premier plan + lancements),
            // sous-fenêtre visible par sous-fenêtre visible.
            val agg = HashMap<String, UsageAggregation.Agg>()
            for ((start, end) in windows) {
                val events = usm.queryEvents(start, end)
                val ev = UsageEvents.Event()
                val list = ArrayList<UsageAggregation.Event>()
                while (events.getNextEvent(ev)) {
                    val pkg = ev.packageName ?: continue
                    val type = when (ev.eventType) {
                        UsageEvents.Event.ACTIVITY_RESUMED,
                        UsageEvents.Event.MOVE_TO_FOREGROUND -> UsageAggregation.Type.RESUMED
                        UsageEvents.Event.ACTIVITY_PAUSED,
                        UsageEvents.Event.MOVE_TO_BACKGROUND -> UsageAggregation.Type.PAUSED
                        else -> continue
                    }
                    list += UsageAggregation.Event(pkg, type, ev.timeStamp)
                }
                // Session à cheval sur le début de la sous-fenêtre (fin de coupure)
                // comptée depuis ce début ; sessions ouvertes closes à la fin (V5).
                UsageAggregation.aggregate(list, start, end, agg)
            }

            for ((pkg, a) in agg) {
                if (a.foregroundMs <= 0 && a.launches == 0) continue
                if (pkg in notScreenTime) continue // notre app, l'accueil SYSTÈME, l'interface système
                val meta = AppMeta.resolve(pm, pkg)
                rows += UsageRow(
                    day = dayLabel,
                    packageName = pkg,
                    appLabel = meta?.first,
                    category = meta?.second,
                    totalForegroundMs = a.foregroundMs,
                    launchCount = a.launches,
                    lastUsedAt = a.lastUsed,
                )
            }
        }
        return rows
    }

    /** Minuit du jour à J-[offset], minuit suivant, + libellé YYYY-MM-DD. */
    private fun dayBounds(offset: Int): Triple<Long, Long, String> {
        val tz = TimeZone.getDefault()
        // Locale.ROOT : calendrier grégorien et chiffres ASCII quelle que soit la langue
        // de l'appareil (ex. arabe/persan, bouddhiste en th) — la clé `day` part au backend.
        val cal = Calendar.getInstance(tz, Locale.ROOT).apply {
            add(Calendar.DAY_OF_YEAR, -offset)
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }
        val start = cal.timeInMillis
        val label = String.format(
            Locale.ROOT, "%04d-%02d-%02d",
            cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1, cal.get(Calendar.DAY_OF_MONTH),
        )
        cal.add(Calendar.DAY_OF_YEAR, 1)
        return Triple(start, cal.timeInMillis, label)
    }
}
