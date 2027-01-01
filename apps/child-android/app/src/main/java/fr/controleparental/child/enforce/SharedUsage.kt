package fr.controleparental.child.enforce

import org.json.JSONObject

/**
 * Limite de temps COMMUNE à tous les appareils de l'enfant (téléphone et tablette).
 *
 * Chaque appareil dépose le temps qu'il a compté aujourd'hui et reçoit la somme des autres
 * (RPC `usage_share`, migration 0100) ; le moteur de règles ajoute cette somme au sien. Une
 * heure sur le téléphone et une heure sur la tablette font deux heures de la limite.
 *
 * Hors ligne, l'appareil garde la dernière somme reçue : il ne bloque pas plus tôt que ce
 * qu'il sait, et se remet à jour dès que le réseau revient. À minuit, tout repart de zéro.
 * Pur, testé en JVM.
 */
object SharedUsage {

    /** Temps compté par CET appareil le jour local [day] (AAAA-MM-JJ). */
    data class Share(
        val day: String,
        val countedMs: Long,
        val byCategory: Map<String, Long>,
        /** Seulement les applis qui ont leur propre limite. */
        val byApp: Map<String, Long>,
        /** Heure murale du calcul : ancienne = écran éteint, rien de nouveau à dire. */
        val atWallMs: Long,
    )

    /**
     * Somme des AUTRES appareils pour le jour [day] ; [devices] = 0 : aucun, ou limite par appareil.
     * [earlierMs] = part de [countedMs] relevée avant le nouvel appairage, sur un appareil retiré depuis
     * (migration 0119) : une somme donnée par le serveur, l'appli ne lit rien d'avant son appairage.
     * [active] = appareils encore appairés parmi [devices].
     */
    data class Others(
        val day: String,
        val devices: Int,
        val countedMs: Long = 0L,
        val byCategory: Map<String, Long> = emptyMap(),
        val byApp: Map<String, Long> = emptyMap(),
        val earlierMs: Long = 0L,
        val active: Int = devices,
    )

    /** Échange toutes les minutes quand un autre appareil compte et que celui-ci sert. */
    const val ACTIVE_MS = 60_000L
    /** Sinon, de loin en loin : nouvelle tablette appairée, réglage changé par les parents. */
    const val IDLE_MS = 10 * 60_000L

    fun total(local: QuotaUsage.Totals, others: Others?, day: String): QuotaUsage.Totals {
        if (others == null || others.devices == 0 || others.day != day) return local
        val categories = HashMap(local.byCategory)
        for ((c, ms) in others.byCategory) categories[c] = (categories[c] ?: 0L) + ms
        return QuotaUsage.Totals(local.totalMs + others.countedMs, categories)
    }

    fun appMs(others: Others?, day: String, pkg: String): Long =
        if (others == null || others.devices == 0 || others.day != day) 0L else others.byApp[pkg] ?: 0L

    /** Temps des autres appareils à montrer à l'enfant (0 : rien à dire). */
    fun othersMs(others: Others?, day: String): Long =
        if (others == null || others.devices == 0 || others.day != day) 0L else others.countedMs

    /** Part de [othersMs] d'avant le nouvel appairage d'aujourd'hui. */
    fun earlierMs(others: Others?, day: String): Long = if (othersMs(others, day) == 0L) 0L else others!!.earlierMs

    /** [last] = 0 : jamais. Temps de l'horloge depuis le démarrage pour [now] et [last]. */
    fun due(now: Long, last: Long, others: Others?, share: Share?, nowWall: Long): Boolean {
        if (share == null) return false
        if (last == 0L) return true
        val inUse = nowWall - share.atWallMs in 0 until 2 * ACTIVE_MS
        // Un appareil retiré ne compte plus rien de nouveau : inutile de demander chaque minute.
        val every = if (others != null && others.devices > 0 && others.active > 0 && inUse) ACTIVE_MS else IDLE_MS
        return now - last >= every
    }

    fun args(deviceId: String, share: Share): JSONObject = JSONObject()
        .put("p_device", deviceId)
        .put("p_day", share.day)
        .put("p_counted_ms", share.countedMs)
        .put("p_by_category", json(share.byCategory, 40))
        .put("p_by_app", json(share.byApp, 300))

    /** Réponse de `usage_share`, ou null si elle est illisible (on garde l'ancienne). */
    fun parseReply(body: String, day: String): Others? = runCatching {
        val o = JSONObject(body)
        if (!o.getBoolean("shared")) Others(day, 0)
        else {
            val counted = o.getLong("counted_ms").coerceAtLeast(0L)
            Others(
                day, o.getInt("others"), counted, map(o.optJSONObject("by_category")), map(o.optJSONObject("by_app")),
                o.optLong("earlier_ms").coerceIn(0L, counted), o.optInt("active", o.getInt("others")),
            )
        }
    }.getOrNull()

    fun serialize(o: Others): String = JSONObject()
        .put("day", o.day).put("devices", o.devices).put("ms", o.countedMs)
        .put("categories", json(o.byCategory, Int.MAX_VALUE)).put("apps", json(o.byApp, Int.MAX_VALUE))
        .put("earlier", o.earlierMs).put("active", o.active).toString()

    fun parse(s: String?): Others? = if (s.isNullOrEmpty()) null else runCatching {
        val o = JSONObject(s)
        Others(
            o.getString("day"), o.getInt("devices"), o.getLong("ms"), map(o.optJSONObject("categories")), map(o.optJSONObject("apps")),
            o.optLong("earlier"), o.optInt("active", o.getInt("devices")),
        )
    }.getOrNull()

    /** Les plus gros temps d'abord, si la limite du serveur obligeait un jour à choisir. */
    private fun json(m: Map<String, Long>, max: Int): JSONObject {
        val o = JSONObject()
        for ((k, v) in m.entries.sortedByDescending { it.value }.take(max)) if (k.isNotEmpty() && v >= 0) o.put(k, v)
        return o
    }

    private fun map(o: JSONObject?): Map<String, Long> {
        val out = HashMap<String, Long>()
        if (o != null) for (k in o.keys()) out[k] = o.optLong(k).coerceAtLeast(0L)
        return out
    }
}
