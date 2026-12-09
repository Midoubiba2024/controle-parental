package fr.controleparental.child.location

import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 20 — Photos jointes par l'enfant à SON SOS (règle n° 1, exception encadrée —
 * docs/02-CONFORMITE.md §2 bis). Logique PURE de la file d'envoi (SosPhotosTest) :
 *  - 1 à [MAX_PER_SOS] photos par SOS, chacune issue d'un GESTE de l'enfant (sélecteur
 *    ou appareil photo du système, SosExtrasCard) ;
 *  - jamais avant le SOS : une photo ne part que pour un SOS que le serveur connaît ;
 *  - file hors ligne : identifiant fixe (rejeu sans doublon), état visible ;
 *  - une photo qui échoue ne bloque jamais rien (ni l'alerte, ni les messages).
 */
object SosPhotos {

    const val MAX_PER_SOS = 3

    /** Côté le plus long d'une photo envoyée (pixels) et qualité JPEG. */
    const val MAX_SIDE = 1600
    const val JPEG_QUALITY = 80

    /** Taille maximale d'un fichier (même borne que le bucket, 2 Mo). */
    const val MAX_BYTES = 2 * 1024 * 1024

    enum class State { PENDING, SENT, REFUSED }

    data class Photo(
        val id: String,
        val sosId: String,
        val bytes: Int,
        val width: Int,
        val height: Int,
        val createdWallMs: Long,
        val state: State = State.PENDING,
    )

    /** Combien de photos l'enfant peut encore joindre à ce SOS. */
    fun remaining(photos: List<Photo>, sosId: String): Int =
        (MAX_PER_SOS - photos.count { it.sosId == sosId && it.state != State.REFUSED }).coerceAtLeast(0)

    /** Côtés après réduction : le plus long ramené à [MAX_SIDE], proportions gardées. */
    fun scaledSize(width: Int, height: Int, maxSide: Int = MAX_SIDE): Pair<Int, Int> {
        if (width <= 0 || height <= 0) return 0 to 0
        val longest = maxOf(width, height)
        if (longest <= maxSide) return width to height
        val f = maxSide.toDouble() / longest
        return maxOf(1, Math.round(width * f).toInt()) to maxOf(1, Math.round(height * f).toInt())
    }

    /** Facteur de sous-échantillonnage (puissance de 2) pour décoder sans saturer la mémoire. */
    fun sampleSize(width: Int, height: Int, maxSide: Int = MAX_SIDE): Int {
        var s = 1
        while (maxOf(width, height) / (s * 2) >= maxSide) s *= 2
        return s
    }

    /** Photos à envoyer : en attente, d'un SOS connu du serveur, récentes, dans l'ordre. */
    fun toSend(photos: List<Photo>, confirmedSos: Set<String>, nowWallMs: Long): List<Photo> =
        photos.filter { it.state == State.PENDING && it.sosId in confirmedSos && nowWallMs - it.createdWallMs <= SosExtras.MAX_AGE_MS }
            .sortedBy { it.createdWallMs }

    fun prune(photos: List<Photo>, nowWallMs: Long): List<Photo> =
        photos.filter { nowWallMs - it.createdWallMs <= SosExtras.MAX_AGE_MS }

    /** Réponse de `sos_photo_register` → chemin du fichier, refus définitif, ou reprise. */
    sealed interface Registered {
        data class Path(val path: String, val ready: Boolean) : Registered
        data object Refused : Registered
        data object Retry : Registered
    }

    fun registered(body: String?, errorCode: String?): Registered {
        if (errorCode != null) return when (SosExtras.outcome(null, errorCode)) {
            SosExtras.Outcome.Refused -> Registered.Refused
            else -> Registered.Retry
        }
        val o = runCatching { JSONObject(body.orEmpty()) }.getOrNull() ?: return Registered.Retry
        val path = o.optString("path")
        return when {
            path.isNotEmpty() -> Registered.Path(path, o.optString("state") == "ready")
            o.optString("error") in setOf("not_allowed", "invalid", "too_many") -> Registered.Refused
            else -> Registered.Retry
        }
    }

    fun encode(photos: List<Photo>): String = JSONArray().apply {
        photos.forEach { p ->
            put(JSONObject().put("id", p.id).put("sos", p.sosId).put("b", p.bytes).put("w", p.width).put("h", p.height)
                .put("at", p.createdWallMs).put("s", p.state.name))
        }
    }.toString()

    fun decode(raw: String?): List<Photo> {
        val a = runCatching { JSONArray(raw.orEmpty()) }.getOrNull() ?: return emptyList()
        return (0 until a.length()).mapNotNull { i ->
            val o = a.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val sos = o.optString("sos").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            Photo(id, sos, o.optInt("b"), o.optInt("w"), o.optInt("h"), o.optLong("at"),
                runCatching { State.valueOf(o.optString("s")) }.getOrDefault(State.PENDING))
        }
    }
}
