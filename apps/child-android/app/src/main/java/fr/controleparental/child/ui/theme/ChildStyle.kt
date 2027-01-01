package fr.controleparental.child.ui.theme

import android.content.Context
import androidx.annotation.StringRes
import fr.controleparental.child.R

enum class Avatar(@StringRes val title: Int) {
    UNICORN(R.string.style_unicorn), DOLPHIN(R.string.style_dolphin),
    FOX(R.string.style_fox), MOON(R.string.style_moon),
}

data class ChildStyle(
    val look: Look = Look.AMANA,
    val avatar: Avatar? = null,
    val large: Boolean = false,
) {
    fun image(young: Boolean) = avatar ?: if (young) Avatar.UNICORN else Avatar.DOLPHIN

    /** Ne réduit jamais le texte demandé dans les réglages Android. */
    fun scale(system: Float) = if (large) maxOf(system, 1.25f) else system
}

/** Choix locaux, indépendants du compte. Toujours relire les noms, jamais les rangs des options. */
class StylePreferences(context: Context) {
    private val prefs = context.getSharedPreferences("child_style", Context.MODE_PRIVATE)

    fun read() = ChildStyle(
        look = Look.entries.find { it.name == prefs.getString("look", null) } ?: Look.AMANA,
        avatar = Avatar.entries.find { it.name == prefs.getString("avatar", null) },
        large = prefs.getBoolean("large", false),
    )

    fun save(style: ChildStyle) {
        prefs.edit().putString("look", style.look.name).putString("avatar", style.avatar?.name)
            .putBoolean("large", style.large).apply()
    }
}
