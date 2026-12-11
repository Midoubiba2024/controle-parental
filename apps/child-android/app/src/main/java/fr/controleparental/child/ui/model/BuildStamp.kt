package fr.controleparental.child.ui.model

import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * LOT 24 — Date d'édition de la version, figée à la COMPILATION (BuildConfig.BUILD_TIME :
 * heure du commit construit par la CI, ISO UTC ; vide en local = « dev »). Affichée en
 * heure locale, courte : « Version 301 · éditée le 10/12/2026 à 23:40 ». Logique PURE
 * (BuildStampTest).
 */
object BuildStamp {

    data class Stamp(val date: String, val time: String)

    private val DATE = DateTimeFormatter.ofPattern("dd/MM/yyyy")
    private val TIME = DateTimeFormatter.ofPattern("HH:mm")

    /** Date et heure locales de l'édition, ou null (version de développement, valeur illisible). */
    fun of(buildTimeIso: String?, zone: ZoneId): Stamp? {
        val t = buildTimeIso?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val local = runCatching { OffsetDateTime.parse(t).atZoneSameInstant(zone) }.getOrNull() ?: return null
        return Stamp(local.format(DATE), local.format(TIME))
    }
}
