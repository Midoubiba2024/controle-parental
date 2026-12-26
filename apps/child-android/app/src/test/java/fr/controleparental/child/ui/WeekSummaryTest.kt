package fr.controleparental.child.ui

import fr.controleparental.child.R
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.WeekSummary
import fr.controleparental.child.ui.model.durationText
import org.junit.Assert.assertEquals
import org.junit.Test

class WeekSummaryTest {

    private fun body(previous: String, label: String = "\"Jeu\"") = """{"week_start":"2027-05-31","days":3,"avg_ms":6000000,"previous_avg_ms":$previous,
        "top_app":{"package":"com.exemple.jeu","label":$label,"ms":9600000},
        "longest":{"day":"2027-06-06","ms":10200000},"shortest":{"day":"2027-06-02","ms":2400000}}"""

    @Test fun troisPhrases() {
        assertEquals(listOf(
            UiText.Res(R.string.week_average_less, listOf(durationText(100), durationText(20))),
            UiText.Res(R.string.week_top_app, listOf(UiText.Raw("Jeu"), durationText(160))),
            UiText.Res(R.string.week_days, listOf(UiText.DayName(0), durationText(170), UiText.DayName(3), durationText(40))),
        ), WeekSummary.sentences(body("7200000")))
    }

    @Test fun comparaisonSeulementSiElleAUnSens() {
        fun premiere(previous: String) = (WeekSummary.sentences(body(previous)).first() as UiText.Res).id
        assertEquals(R.string.week_average, premiere("null"))
        assertEquals(R.string.week_average_same, premiere("6200000"))
        assertEquals(R.string.week_average_more, premiere("3000000"))
    }

    @Test fun sansNomDApplicationNiBilan() {
        val res = WeekSummary.sentences(body("null", "null"))[1] as UiText.Res
        assertEquals(UiText.Raw("com.exemple.jeu"), res.args.first())
        for (vide in listOf("null", "", "{}", "pas du JSON")) assertEquals(vide, emptyList<UiText>(), WeekSummary.sentences(vide))
    }
}
