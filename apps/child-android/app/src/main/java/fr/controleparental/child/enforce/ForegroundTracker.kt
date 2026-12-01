package fr.controleparental.child.enforce

/**
 * LOT 13a — Suivi PUR (sans dépendance Android, testable en JVM) de l'application
 * au premier plan et du temps d'usage du jour.
 *
 * Pourquoi : l'ancien code relisait à chaque passage les 10 dernières secondes
 * d'événements d'usage. Sans nouvel événement il ne savait plus quelle appli était
 * devant, et l'écran de pause disparaissait ~10 s après l'ouverture d'une appli
 * bloquée (ou n'apparaissait jamais si l'enfant y était déjà). Ici l'ÉTAT est
 * conservé entre deux passages : on applique les événements au fil de l'eau
 * ([apply]) et l'appli au premier plan reste connue tant qu'aucun événement ne dit
 * le contraire.
 *
 * Modèle volontairement simple — UNE appli au premier plan :
 *   * la dernière appli « reprise » (RESUMED) est devant ;
 *   * elle cesse de l'être quand toutes ses activités reprises sont « mises en
 *     pause » (PAUSED) sans qu'une autre appli prenne la suite (retour à rien :
 *     écran éteint, assistant…) ;
 *   * un PAUSED perdu est sans effet durable (le RESUMED suivant d'une autre appli
 *     prend la main) ; un RESUMED perdu fait échouer OUVERT (rien devant → pas
 *     d'écran de pause), jamais l'inverse.
 * Limites connues (documentées dans docs/06) : écran partagé et image dans l'image
 * (seule la dernière appli reprise est évaluée).
 *
 * Redémarrage du téléphone (K12) : DEVICE_SHUTDOWN est AUSSI émis après ~3,5 s
 * d'appui sur le bouton marche, sans que le téléphone s'éteigne forcément : seul,
 * il ne change rien (simple signe de vie). C'est DEVICE_STARTUP ([Type.STARTUP])
 * qui marque le vrai redémarrage : la session ouverte est close au DERNIER SIGNE
 * DE VIE qui le précède, puis l'état est vidé. Avant Android 10 (aucun des deux
 * événements), l'appelant injecte un STARTUP synthétique précédé du dernier signe
 * de vie qu'il a persisté ([syntheticStartupEvents]).
 *
 * Temps d'usage : une seule session ouverte à la fois (celle de l'appli devant),
 * donc jamais de double comptage. Le temps n'est PAS compté quand l'écran est
 * éteint ni pendant que l'écran de pause recouvre l'appli (BLOCK_SHOWN →
 * BLOCK_HIDDEN) : regarder l'écran de pause ne consomme pas le quota, sinon un
 * bonus accordé plus tard serait déjà entamé.
 *
 * Non thread-safe : l'appelant sérialise les accès.
 */
class ForegroundTracker {

    enum class Type { RESUMED, PAUSED, SCREEN_OFF, SCREEN_ON, SHUTDOWN, STARTUP, BLOCK_SHOWN, BLOCK_HIDDEN }

    /** [pkg]/[cls] : paquet et activité (RESUMED/PAUSED seulement). [ts] en epoch ms. */
    data class Event(val type: Type, val pkg: String?, val cls: String?, val ts: Long)

    private var current: String? = null
    /** Activités reprises du paquet courant → horodatage de leur reprise. */
    private val resumed = HashMap<String, Long>()
    private var currentSince = 0L
    private var lastPausedPkg: String? = null
    private var lastPausedAt = 0L

    private var screenOff = false
    private var screenStateAt = Long.MIN_VALUE
    private var blockShown = false

    private var countFrom = 0L
    private var sessionStart = NONE
    private val usage = HashMap<String, Long>()

    /** Événements déjà appliqués dans la zone de recouvrement des lectures. */
    private val seen = HashSet<Event>()

    /**
     * Dernier signe de vie : horodatage le plus récent d'un événement appliqué ou
     * observé en direct, même ignoré comme périmé (0 = aucun).
     */
    var lastEventTs = 0L
        private set

    /**
     * Remise à zéro complète (démarrage du service). Le temps n'est compté qu'à
     * partir de [countFrom] (début du jour, ou appairage s'il est plus récent).
     */
    fun reset(countFrom: Long) {
        current = null; resumed.clear(); currentSince = 0L
        lastPausedPkg = null; lastPausedAt = 0L
        screenOff = false; screenStateAt = Long.MIN_VALUE; blockShown = false
        sessionStart = NONE; usage.clear(); seen.clear(); lastEventTs = 0L
        this.countFrom = countFrom
    }

    /**
     * Changement de jour : les compteurs repartent de zéro à [countFrom], l'état
     * de premier plan est CONSERVÉ (une appli ouverte à 23 h 50 reste devant à
     * minuit, et son temps compte à partir de minuit).
     *
     * Jamais pour un changement d'heure ou de fuseau : le temps déjà compté serait
     * perdu (aller-retour de fuseau = usage du jour effacé). Dans ce cas on
     * RECONSTRUIT : [reset] puis [apply] des événements relus.
     */
    fun rollover(countFrom: Long) {
        usage.clear()
        this.countFrom = countFrom
    }

    /**
     * Applique un lot d'événements (ordre quelconque : trié ici). [windowStart] =
     * début de la fenêtre lue ; les lectures se recouvrant, un événement déjà
     * appliqué est ignoré.
     */
    fun apply(events: List<Event>, windowStart: Long = Long.MIN_VALUE) {
        for (ev in events.sortedBy { it.ts }) {
            if (!seen.add(ev)) continue
            step(ev)
        }
        // Seuls les événements de la fenêtre courante peuvent revenir à la lecture suivante.
        seen.retainAll { it.ts >= windowStart }
    }

    private fun step(ev: Event) {
        stepState(ev)
        if (ev.ts > lastEventTs) lastEventTs = ev.ts
    }

    private fun stepState(ev: Event) {
        when (ev.type) {
            Type.RESUMED -> {
                val pkg = ev.pkg ?: return
                // Une reprise prouve que l'écran est allumé (SCREEN_ON perdu).
                if (screenOff && ev.ts >= screenStateAt) { screenOff = false; screenStateAt = ev.ts }
                if (pkg != current) {
                    // Événement arrivé en retard, plus ancien que l'état connu : ignoré.
                    if (current != null && ev.ts < currentSince) return
                    if (current == null && pkg == lastPausedPkg && ev.ts < lastPausedAt) return
                    closeSession(ev.ts)
                    current = pkg
                    resumed.clear()
                    currentSince = ev.ts
                }
                openSession(ev.ts)
                val key = ev.cls.orEmpty()
                if ((resumed[key] ?: Long.MIN_VALUE) < ev.ts) resumed[key] = ev.ts
                lastPausedPkg = null
            }
            Type.PAUSED -> {
                if (ev.pkg == null || ev.pkg != current) return
                val key = ev.cls.orEmpty()
                val at = resumed[key] ?: return          // activité jamais vue reprise
                if (at > ev.ts) return                   // pause antérieure à la reprise (désordre)
                resumed.remove(key)
                if (resumed.isEmpty()) {
                    closeSession(ev.ts)
                    lastPausedPkg = current
                    lastPausedAt = ev.ts
                    current = null
                }
            }
            // Un événement d'écran plus ancien que le dernier état connu (lu en
            // retard, après l'observation en direct) ne rembobine rien.
            Type.SCREEN_OFF -> if (ev.ts >= screenStateAt) {
                closeSession(ev.ts); screenOff = true; screenStateAt = ev.ts
            }
            Type.SCREEN_ON -> if (ev.ts >= screenStateAt) {
                screenOff = false; screenStateAt = ev.ts; openSession(ev.ts)
            }
            // Appui long sur le bouton marche OU vrai arrêt : on ne sait pas encore.
            // Seul effet : signe de vie (dans [step]). Sert aussi à porter le signe
            // de vie persisté par le service ([syntheticStartupEvents]).
            Type.SHUTDOWN -> Unit
            Type.STARTUP -> {
                // Le téléphone a redémarré : la session ouverte s'arrête au dernier
                // signe de vie connu avant ce redémarrage (jamais au redémarrage :
                // la nuit téléphone éteint ne compte pas). Un second STARTUP
                // (synthétique + réel) ne trouve plus rien à clore.
                closeSession(if (lastEventTs == 0L) ev.ts else minOf(lastEventTs, ev.ts))
                current = null; resumed.clear(); currentSince = 0L; lastPausedPkg = null
                screenOff = false; screenStateAt = maxOf(screenStateAt, ev.ts); blockShown = false
            }
            Type.BLOCK_SHOWN -> { closeSession(ev.ts); blockShown = true }
            Type.BLOCK_HIDDEN -> { blockShown = false; openSession(ev.ts) }
        }
    }

    private fun openSession(ts: Long) {
        if (current != null && !screenOff && !blockShown && sessionStart == NONE) sessionStart = ts
    }

    private fun closeSession(ts: Long) {
        val pkg = current
        if (pkg != null && sessionStart != NONE) {
            val ms = ts - maxOf(sessionStart, countFrom)
            if (ms > 0) usage[pkg] = (usage[pkg] ?: 0L) + ms
        }
        sessionStart = NONE
    }

    /**
     * Paquet au premier plan à [now], ou null si aucun n'est connu. Entre la pause
     * d'une activité et la reprise de la suivante (quelques millisecondes), le
     * paquet tout juste mis en pause reste « devant » pendant [PAUSE_DEBOUNCE_MS] :
     * l'écran de pause ne clignote pas lors d'un changement d'écran dans l'appli.
     */
    fun foregroundPackage(now: Long): String? =
        current ?: lastPausedPkg?.takeIf { now - lastPausedAt in 0 until PAUSE_DEBOUNCE_MS }

    /** Instant où le paquet courant est passé devant (0 si aucun). */
    val foregroundSince: Long get() = if (current != null) currentSince else 0L

    /** Écran de pause affiché/retiré à [now] (le temps recouvert n'est pas compté). */
    fun setBlockShown(shown: Boolean, now: Long) {
        if (shown == blockShown) return
        step(Event(if (shown) Type.BLOCK_SHOWN else Type.BLOCK_HIDDEN, null, null, now))
    }

    val isBlockShown: Boolean get() = blockShown

    /**
     * État de l'écran OBSERVÉ en direct par l'appelant (PowerManager.isInteractive).
     * Complète les événements SCREEN_ON/SCREEN_OFF, qui n'existent pas avant
     * Android 9 et peuvent manquer : écran éteint, aucun temps n'est compté même
     * si la mise en pause de l'appli n'a jamais été signalée.
     */
    fun setScreenOn(on: Boolean, now: Long) {
        if (on == !screenOff) return
        step(Event(if (on) Type.SCREEN_ON else Type.SCREEN_OFF, null, null, now))
    }

    /** Temps d'usage du jour par paquet à [now], session en cours comprise. */
    fun usageSnapshot(now: Long): Map<String, Long> {
        val pkg = current
        if (pkg == null || sessionStart == NONE) return HashMap(usage)
        val out = HashMap(usage)
        val ms = now - maxOf(sessionStart, countFrom)
        if (ms > 0) out[pkg] = (out[pkg] ?: 0L) + ms
        return out
    }

    companion object {
        private const val NONE = Long.MIN_VALUE
        const val PAUSE_DEBOUNCE_MS = 500L

        /**
         * Codes de android.app.usage.UsageEvents.Event (recopiés : certains
         * n'existent qu'à partir des API 28/29, absents sous minSdk 26 — ils ne
         * sont alors simplement jamais émis).
         */
        fun typeOf(androidEventType: Int): Type? = when (androidEventType) {
            1 -> Type.RESUMED        // ACTIVITY_RESUMED / MOVE_TO_FOREGROUND
            2 -> Type.PAUSED         // ACTIVITY_PAUSED / MOVE_TO_BACKGROUND
            15 -> Type.SCREEN_ON     // SCREEN_INTERACTIVE (API 28)
            16 -> Type.SCREEN_OFF    // SCREEN_NON_INTERACTIVE (API 28)
            26 -> Type.SHUTDOWN      // DEVICE_SHUTDOWN (API 29) — aussi sur appui long
            27 -> Type.STARTUP       // DEVICE_STARTUP (API 29)
            else -> null
        }

        /**
         * STARTUP à injecter dans la relecture d'amorçage : avant Android 10, le
         * système ne signale pas le redémarrage, et une appli devant à l'extinction
         * (aucune mise en pause émise) compterait toute la nuit le lendemain.
         * [bootAtMs] = maintenant − SystemClock.elapsedRealtime() ; null si le
         * démarrage précède la fenêtre relue ([windowStartMs]) : rien à clore.
         * Sans effet en plus d'un vrai DEVICE_STARTUP (Android 10+), toujours
         * postérieur au démarrage : il ne retrouve plus rien d'ouvert d'avant.
         * Préférer [syntheticStartupEvents], qui tient compte du dernier signe de vie.
         */
        fun syntheticStartup(bootAtMs: Long, windowStartMs: Long): Event? =
            if (bootAtMs <= windowStartMs) null else Event(Type.STARTUP, null, null, bootAtMs)

        /**
         * Événements à injecter dans la relecture d'amorçage (V8) : liste vide si le
         * démarrage précède la fenêtre relue ; sinon, dans l'ordre, un « signe de
         * vie » à [lastSignOfLifeMs] puis le STARTUP à [bootAtMs].
         *
         * Sans lui, avant Android 10, le STARTUP synthétique clôt la session au
         * dernier ÉVÉNEMENT connu, qui peut dater de bien avant l'extinction (jeu
         * ouvert à 12:00, aucun événement, extinction vers 12:50 : rien compté).
         * [lastSignOfLifeMs] = dernier signe de vie persisté par le service (heure
         * murale, au plus toutes les 30 s, écran allumé) ; il n'est retenu que s'il
         * est dans [[windowStartMs], [bootAtMs]) — postérieur au démarrage, il a été
         * écrit par le téléphone déjà redémarré. Il est porté par un SHUTDOWN, qui ne
         * change aucun état mais compte comme signe de vie ([lastEventTs]) : la
         * session ouverte est donc close à max(dernier événement, signe de vie),
         * jamais au-delà du démarrage. Sans effet en plus des vrais
         * DEVICE_SHUTDOWN/STARTUP (Android 10+) : aucun double comptage.
         */
        fun syntheticStartupEvents(bootAtMs: Long, windowStartMs: Long, lastSignOfLifeMs: Long?): List<Event> {
            val startup = syntheticStartup(bootAtMs, windowStartMs) ?: return emptyList()
            val signOfLife = lastSignOfLifeMs?.takeIf { it >= windowStartMs && it < bootAtMs }
                ?: return listOf(startup)
            return listOf(Event(Type.SHUTDOWN, null, null, signOfLife), startup)
        }
    }
}
