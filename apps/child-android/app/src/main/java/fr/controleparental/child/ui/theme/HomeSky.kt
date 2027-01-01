package fr.controleparental.child.ui.theme

import fr.controleparental.child.ui.model.TodayUi

/** La zone écrite reste unie. Le dégradé et les dessins commencent sous les secours. */
enum class HomeSky(val dayTop: Long, val darkTop: Long) {
    MORNING(0xFFFFDCD8, 0xFF482E40),
    DAY(0xFFBBDEEF, 0xFF183D54),
    SUNSET(0xFF233F4D, 0xFF172E3C),
    NIGHT(0xFF18243F, 0xFF101A31);

    val evening get() = this == NIGHT || this == SUNSET
    fun top(dark: Boolean) = if (dark) darkTop else dayTop
    fun ink(dark: Boolean) = if (dark || evening) 0xFFFFFFFF else 0xFF22343E

    companion object {
        fun of(today: TodayUi): HomeSky {
            val minute = today.localTime.hour * 60 + today.localTime.minute
            val bedtime = today.bedtime ?: 21 * 60
            return when {
                minute < 6 * 60 || minute >= bedtime - 45 -> NIGHT
                minute >= bedtime - 150 -> SUNSET
                minute < 10 * 60 -> MORNING
                else -> DAY
            }
        }
    }
}
