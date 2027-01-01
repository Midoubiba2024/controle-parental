package fr.controleparental.child.ui.model

import fr.controleparental.child.enforce.AccessPolicyData
import java.time.Instant
import java.time.ZoneId

/** Horaire communiqué par les parents. Aucune coordonnée ni présomption de présence. */
data class ExpectedArrival(
    val name: String, val minute: Int, val days: Int?,
    val showParisTime: Boolean = false,
) {
    companion object {
        private val paris = ZoneId.of("Europe/Paris")

        fun upcoming(
            items: List<ExpectedArrival>, nowMs: Long, enabled: Boolean, policy: AccessPolicyData?,
            phoneZone: ZoneId = ZoneId.systemDefault(),
        ): List<ExpectedArrival> {
            if (!enabled) return emptyList()
            val now = Instant.ofEpochMilli(nowMs).atZone(paris)
            val date = now.toLocalDate().toString()
            val from = policy?.vacationFrom
            val until = policy?.vacationUntil
            if ((from?.let { it <= date } ?: (until != null)) && (until == null || date <= until)) return emptyList()
            val bit = 1 shl (now.dayOfWeek.value % 7)
            return items.filter { (it.days ?: 0) and bit != 0 && it.minute in (now.hour * 60 + now.minute)..1439 }
                .sortedBy { it.minute }
                .map { arrival ->
                    // Comparer les heures à l’arrivée, y compris les jours de changement d’heure.
                    val at = now.toLocalDate().atTime(arrival.minute / 60, arrival.minute % 60).atZone(paris)
                    arrival.copy(showParisTime = at.offset != at.withZoneSameInstant(phoneZone).offset)
                }
        }
    }
}
