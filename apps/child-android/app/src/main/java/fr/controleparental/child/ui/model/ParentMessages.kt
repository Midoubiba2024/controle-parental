package fr.controleparental.child.ui.model

import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/**
 * LOT 24 — Messages des parents (table `messages`, LOT 5) sur l'accueil. Constat PROD du
 * 10/12/2026 : « Message de tes parents · 01:22 — couc salut » restait affiché en
 * permanence, même après un retrait de l'appareil et un nouvel appairage (le message datait
 * de l'ANCIEN appairage).
 *
 * Logique PURE (ParentMessagesTest) :
 *  - [floorMs] : seuls les messages envoyés depuis l'appairage COURANT sont lus (même
 *    esprit que l'invariant c) — un retrait suivi d'un nouvel appairage repart de zéro ;
 *  - [highlightedId] : la carte mise en avant ne montre que le dernier message, et
 *    seulement pendant [HIGHLIGHT_MS] après son envoi (ce canal n'a pas de « J'ai lu » :
 *    l'ouverture de l'écran pose read_at d'office) ; les autres restent consultables,
 *    repliés, dans « Messages de mes parents » ;
 *  - [whenOf] : jamais l'heure seule pour un message d'un autre jour (« hier à 01:22 »,
 *    « le 09/12 à 01:22 »).
 */
object ParentMessages {

    const val HIGHLIGHT_MS = 24 * 60 * 60_000L

    /** Tolérance d'horloge entre le téléphone (heure d'appairage) et le serveur. */
    const val CLOCK_SKEW_MS = 60_000L

    /**
     * Borne basse de lecture : le plus tardif de [sinceIso] (filigrane des notifications)
     * et de l'appairage courant ([enrolledAtMs], 0 = enrôlement ancien sans borne).
     */
    fun floorMs(sinceIso: String?, enrolledAtMs: Long): Long {
        val since = sinceIso?.let { epochMs(it) } ?: 0L
        val pairing = if (enrolledAtMs > 0) enrolledAtMs - CLOCK_SKEW_MS else 0L
        return maxOf(since, pairing, 0L)
    }

    /** Le message encore mis en avant sur l'accueil (le dernier, envoyé il y a moins de 24 h). */
    fun highlightedId(messages: List<ParentMessageUi>, nowMs: Long): String? {
        val last = messages.lastOrNull() ?: return null
        val sent = last.sentAtMs ?: return null
        val age = nowMs - sent
        return last.id.takeIf { age in -CLOCK_SKEW_MS until HIGHLIGHT_MS }
    }

    enum class Day { TODAY, YESTERDAY, OTHER }

    /** Quand un message a été envoyé, pour le titre de sa carte. */
    data class When(val day: Day, val dayOfMonth: Int, val month: Int, val minuteOfDay: Int)

    fun whenOf(sentAtMs: Long, nowMs: Long, zone: ZoneId): When {
        val sent = Instant.ofEpochMilli(sentAtMs).atZone(zone)
        val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
        val days = ChronoUnit.DAYS.between(sent.toLocalDate(), today)
        val day = when (days) {
            0L -> Day.TODAY
            1L -> Day.YESTERDAY
            else -> Day.OTHER
        }
        return When(day, sent.dayOfMonth, sent.monthValue, sent.hour * 60 + sent.minute)
    }

    fun epochMs(iso: String): Long? = runCatching { java.time.OffsetDateTime.parse(iso).toInstant().toEpochMilli() }.getOrNull()

    fun iso(ms: Long): String = Instant.ofEpochMilli(ms).toString()
}
