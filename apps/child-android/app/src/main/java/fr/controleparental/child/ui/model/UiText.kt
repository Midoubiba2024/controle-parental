package fr.controleparental.child.ui.model

import android.content.Context
import android.text.format.DateFormat
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import fr.controleparental.child.R
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Calendar
import java.util.Locale

/**
 * LOT 16 — Texte d'écran DÉCRIT par la logique (pure, testable sur JVM) et RÉSOLU par
 * l'interface dans strings.xml : aucun texte en dur, et les tests de logique vérifient
 * QUELLE phrase est affichée (son identifiant) sans dépendre de la langue.
 */
sealed interface UiText {
    /** Phrase de strings.xml ; un argument peut lui-même être un [UiText]. */
    data class Res(@StringRes val id: Int, val args: List<Any> = emptyList()) : UiText

    /** Pluriel de strings.xml (le nombre est aussi le premier argument par défaut). */
    data class Plural(@PluralsRes val id: Int, val count: Int, val args: List<Any> = listOf(count)) : UiText

    /** Heure de la journée (minutes depuis minuit), au format choisi sur le téléphone (12 h / 24 h). */
    data class TimeOfDay(val minuteOfDay: Int) : UiText

    /** Nom du jour (0 = dimanche … 6 = samedi), dans la langue du téléphone. */
    data class DayName(val dow: Int, val short: Boolean = false) : UiText

    /** Liste de textes séparés par [separator] (ressource), ex. « lun., mar. ». */
    data class Joined(val parts: List<UiText>, @StringRes val separator: Int = R.string.list_separator) : UiText

    /** Donnée venue de l'extérieur (nom d'appli, message des parents) : affichée telle quelle. */
    data class Raw(val value: String) : UiText

    fun resolve(context: Context): String = when (this) {
        is Res -> context.getString(id, *args.map { resolveArg(context, it) }.toTypedArray())
        is Plural -> context.resources.getQuantityString(id, count, *args.map { resolveArg(context, it) }.toTypedArray())
        is TimeOfDay -> {
            val cal = Calendar.getInstance().apply {
                set(Calendar.HOUR_OF_DAY, (minuteOfDay / 60) % 24)
                set(Calendar.MINUTE, minuteOfDay % 60)
            }
            DateFormat.getTimeFormat(context).format(cal.time)
        }
        is DayName -> {
            val locale = context.resources.configuration.locales[0] ?: Locale.getDefault()
            val day = DayOfWeek.of(if (dow == 0) 7 else dow)
            day.getDisplayName(if (short) TextStyle.SHORT else TextStyle.FULL, locale)
                .replaceFirstChar { if (it.isLowerCase()) it.titlecase(locale) else it.toString() }
        }
        is Joined -> parts.joinToString(context.getString(separator)) { it.resolve(context) }
        is Raw -> value
    }

    private fun resolveArg(context: Context, arg: Any): Any = if (arg is UiText) arg.resolve(context) else arg
}

/** Résout le texte dans la composition courante. */
@Composable
fun UiText.text(): String = resolve(LocalContext.current)

/** Durée lisible (« 45 min », « 2 h », « 1 h 15 ») avec les formats de l'écran de pause. */
fun durationText(minutes: Int): UiText = when {
    minutes < 60 -> UiText.Res(R.string.block_duration_minutes, listOf(minutes))
    minutes % 60 == 0 -> UiText.Res(R.string.block_duration_hours, listOf(minutes / 60))
    else -> UiText.Res(R.string.block_duration_hours_minutes, listOf(minutes / 60, minutes % 60))
}
