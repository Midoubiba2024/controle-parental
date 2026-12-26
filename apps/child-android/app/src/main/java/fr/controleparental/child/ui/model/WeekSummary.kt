package fr.controleparental.child.ui.model

import fr.controleparental.child.R
import org.json.JSONObject
import java.time.LocalDate
import kotlin.math.abs

/**
 * Bilan de la dernière semaine complète, en trois phrases. Les chiffres viennent du serveur
 * (week_summary, 0105) : les parents lisent exactement les mêmes. Pur (sans Android).
 */
object WeekSummary {

    /** En dessous, « comme la semaine d'avant » (même seuil que l'application des parents). */
    private const val SAME_MINUTES = 5

    /** Les trois phrases ; liste vide : pas assez de relevés, ou réponse illisible. */
    fun sentences(body: String): List<UiText> = runCatching {
        val o = JSONObject(body)
        val average = minutes(o.getLong("avg_ms"))
        val app = o.getJSONObject("top_app")
        val longest = o.getJSONObject("longest")
        val shortest = o.getJSONObject("shortest")
        listOf(
            average(average, if (o.isNull("previous_avg_ms")) null else minutes(o.getLong("previous_avg_ms"))),
            UiText.Res(R.string.week_top_app, listOf(
                UiText.Raw(if (app.isNull("label")) app.getString("package") else app.getString("label")), duration(app))),
            UiText.Res(R.string.week_days, listOf(day(longest), duration(longest), day(shortest), duration(shortest))),
        )
    }.getOrDefault(emptyList())

    private fun average(now: Int, before: Int?): UiText {
        val diff = if (before == null) null else now - before
        val time = durationText(now)
        return when {
            diff == null -> UiText.Res(R.string.week_average, listOf(time))
            abs(diff) < SAME_MINUTES -> UiText.Res(R.string.week_average_same, listOf(time))
            diff < 0 -> UiText.Res(R.string.week_average_less, listOf(time, durationText(-diff)))
            else -> UiText.Res(R.string.week_average_more, listOf(time, durationText(diff)))
        }
    }

    private fun minutes(ms: Long): Int = Math.round(ms / 60_000.0).toInt()
    private fun duration(o: JSONObject): UiText = durationText(minutes(o.getLong("ms")))
    private fun day(o: JSONObject): UiText = UiText.DayName(LocalDate.parse(o.getString("day")).dayOfWeek.value % 7)
}
