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
 * Écran partagé et fenêtres (courants sur tablette) : depuis Android 10, plusieurs
 * applis sont « reprises » EN MÊME TEMPS, et la dernière ouverte n'est pas la seule à
 * l'écran. Avec [isHome], les autres sont suivies aussi ([besides]) : une appli bloquée
 * ne reste pas utilisable à côté d'une autre, et son temps compte. Une appli y entre
 * parce que la suivante est reprise SANS qu'elle ait été mise en pause ; elle en sort
 * dès qu'elle est mise en pause ou arrêtée, et toutes en sortent au retour à l'accueil
 * ou à l'extinction de l'écran : une mise en pause perdue ne dure pas.
 * Limite connue (docs/06) : image dans l'image (la vignette est une appli en pause).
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
class ForegroundTracker(
    /**
     * Écran d'accueil, toujours SEUL : à sa reprise, plus rien n'est suivi à côté.
     * null : une seule appli à la fois (avant Android 10).
     */
    private val isHome: ((String) -> Boolean)? = null,
    /** Écran d'urgence (composeur, appel, SOS) : voir [EMERGENCY_CLOSED_MS]. */
    private val isEmergency: (String) -> Boolean = { false },
) {

    enum class Type { RESUMED, PAUSED, STOPPED, SCREEN_OFF, SCREEN_ON, SHUTDOWN, STARTUP, BLOCK_SHOWN, BLOCK_HIDDEN }

    /** [pkg]/[cls] : paquet et activité (RESUMED/PAUSED/STOPPED seulement). [ts] en epoch ms. */
    data class Event(val type: Type, val pkg: String?, val cls: String?, val ts: Long)

    private var current: String? = null
    /** Activités reprises du paquet courant → horodatage de leur reprise. */
    private val resumed = HashMap<String, Long>()
    private var currentSince = 0L
    private var lastPausedPkg: String? = null
    private var lastPausedAt = 0L
    /** [current] était à côté : elle est devant parce que l'appli de devant ([lastPausedPkg]) s'est fermée. */
    private var promoted = false

    /** Applis encore à l'écran à côté de [current] : leurs activités reprises, et depuis quand. */
    private class Beside(val activities: HashMap<String, Long>, val since: Long)
    private val beside = LinkedHashMap<String, Beside>()

    /**
     * Écran d'urgence qui vient de disparaître, et quand : il compte encore comme affiché pendant
     * [EMERGENCY_CLOSED_MS]. En passant à l'écran partagé, Android peut mettre le composeur en pause et le
     * relancer ; entre les deux, seule l'autre moitié (le jeu bloqué) est « reprise ».
     */
    private var goneEmergency: String? = null
    private var goneEmergencyAt = 0L
    /** Dernière fois que l'accueil était devant : ce qui date d'avant n'est plus à l'écran. */
    private var homeAt = Long.MIN_VALUE

    private var screenOff = false
    private var screenStateAt = Long.MIN_VALUE
    private var blockShown = false

    private var countFrom = 0L
    private var sessionStart = NONE
    /** Temps du jour par ENSEMBLE d'applis à l'écran : deux applis côte à côte = une seule période. */
    private val usage = HashMap<Set<String>, Long>()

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
        current = null; resumed.clear(); currentSince = 0L; beside.clear(); promoted = false
        lastPausedPkg = null; lastPausedAt = 0L; goneEmergency = null; homeAt = Long.MIN_VALUE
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
                    // Sauf le composeur : resté à l'écran à côté de [current], il ne doit pas être oublié.
                    if (current != null && ev.ts < currentSince) { lateEmergency(pkg, ev.cls.orEmpty(), ev.ts); return }
                    if (current == null && pkg == lastPausedPkg && ev.ts < lastPausedAt) return
                    closeSession(ev.ts)
                    bringToFront(pkg, ev.ts)
                }
                openSession(ev.ts)
                val key = ev.cls.orEmpty()
                if ((resumed[key] ?: Long.MIN_VALUE) < ev.ts) resumed[key] = ev.ts
                lastPausedPkg = null; promoted = false
            }
            Type.PAUSED -> {
                if (ev.pkg == null) return
                if (ev.pkg != current) { leaveBeside(ev.pkg, ev.cls.orEmpty(), ev.ts); return }
                val key = ev.cls.orEmpty()
                val at = resumed[key] ?: return          // activité jamais vue reprise
                if (at > ev.ts) return                   // pause antérieure à la reprise (désordre)
                resumed.remove(key)
                if (resumed.isEmpty()) {
                    emergencyGone(ev.pkg, ev.ts)
                    closeSession(ev.ts)
                    lastPausedPkg = current
                    lastPausedAt = ev.ts
                    current = null
                    // L'autre moitié de l'écran, toujours là, redevient l'appli de devant.
                    beside.keys.lastOrNull()?.let { promote(it); openSession(ev.ts) }
                }
            }
            // Arrêtée ou détruite (plantage compris) sans mise en pause signalée : elle n'est plus à
            // côté. Pour l'appli de devant, rien ne change : la reprise suivante fait foi.
            // Composeur tout juste repris : c'est l'arrêt de son ANCIEN écran, relancé par Android.
            Type.STOPPED -> if (ev.pkg != null && ev.pkg != current) {
                val at = beside[ev.pkg]?.activities?.get(ev.cls.orEmpty())
                if (at == null || ev.ts - at >= EMERGENCY_CLOSED_MS || !isEmergency(ev.pkg)) leaveBeside(ev.pkg, ev.cls.orEmpty(), ev.ts)
            }
            // Un événement d'écran plus ancien que le dernier état connu (lu en
            // retard, après l'observation en direct) ne rembobine rien.
            Type.SCREEN_OFF -> if (ev.ts >= screenStateAt) {
                // Écran rallumé : les applis encore ouvertes sont reprises, donc signalées de nouveau.
                closeSession(ev.ts); screenOff = true; screenStateAt = ev.ts; beside.clear(); goneEmergency = null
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
                current = null; resumed.clear(); currentSince = 0L; lastPausedPkg = null; beside.clear(); promoted = false
                goneEmergency = null
                screenOff = false; screenStateAt = maxOf(screenStateAt, ev.ts); blockShown = false
            }
            Type.BLOCK_SHOWN -> { closeSession(ev.ts); blockShown = true }
            Type.BLOCK_HIDDEN -> { blockShown = false; openSession(ev.ts) }
        }
    }

    /** [pkg] passe devant ; l'appli qui y était, si elle n'a pas été mise en pause, reste à côté. */
    private fun bringToFront(pkg: String, ts: Long) {
        val previous = current
        val back = beside.remove(pkg)
        if (isHome == null || isHome.invoke(pkg)) { beside.clear(); goneEmergency = null; homeAt = ts }
        else if (previous != null && resumed.isNotEmpty() && !isHome.invoke(previous)) {
            // Changement d'écran DANS l'appli de devant : celle d'à côté n'a pas bougé.
            beside[previous] = Beside(HashMap(resumed), if (promoted) currentSince else ts)
        }
        current = pkg
        resumed.clear()
        back?.let { resumed.putAll(it.activities) }
        currentSince = ts
    }

    /**
     * L'appli de devant s'est fermée : [pkg], à côté, prend sa place. Elle était déjà à l'écran :
     * [currentSince] ne change pas (un appui sur « Appel d'urgence » reste donc en attente).
     */
    private fun promote(pkg: String) {
        val app = beside.remove(pkg) ?: return
        current = pkg
        resumed.clear(); resumed.putAll(app.activities)
        currentSince = app.since
        promoted = true
    }

    private fun emergencyGone(pkg: String, ts: Long) {
        // Avant Android 10 : une seule appli à la fois, donc aucune moitié d'écran à protéger.
        if (isHome != null && isEmergency(pkg)) { goneEmergency = pkg; goneEmergencyAt = ts }
    }

    /**
     * Reprise de [pkg] apprise après celle, plus récente, de l'appli de devant. Un écran d'urgence
     * est alors à côté d'elle (règle n° 3), sauf si on le sait parti depuis : mis en pause, retour à
     * l'accueil ou écran éteint. Sa mise en pause, si elle suit, l'en retire.
     */
    private fun lateEmergency(pkg: String, cls: String, ts: Long) {
        val home = isHome ?: return
        if (!isEmergency(pkg) || ts < homeAt || ts < screenStateAt || current?.let(home) != false) return
        if (goneEmergency == pkg && goneEmergencyAt >= ts) return
        val app = beside.getOrPut(pkg) { Beside(HashMap(), ts) }
        if ((app.activities[cls] ?: Long.MIN_VALUE) < ts) app.activities[cls] = ts
    }

    /** Une activité d'une appli d'à côté n'est plus à l'écran ; sans aucune activité, l'appli non plus. */
    private fun leaveBeside(pkg: String, cls: String, ts: Long) {
        val app = beside[pkg] ?: return
        val at = app.activities[cls] ?: return
        if (at > ts) return
        app.activities.remove(cls)
        if (app.activities.isNotEmpty()) return
        emergencyGone(pkg, ts)
        closeSession(ts)
        beside.remove(pkg)
        openSession(ts)
    }

    private fun openSession(ts: Long) {
        if (current != null && !screenOff && !blockShown && sessionStart == NONE) sessionStart = ts
    }

    private fun closeSession(ts: Long) {
        val pkg = current
        if (pkg != null && sessionStart != NONE) add(usage, onScreen(pkg), ts)
        sessionStart = NONE
    }

    private fun onScreen(front: String): Set<String> = if (beside.isEmpty()) setOf(front) else beside.keys + front

    private fun add(into: MutableMap<Set<String>, Long>, apps: Set<String>, ts: Long) {
        val ms = ts - maxOf(sessionStart, countFrom)
        if (ms > 0) into[apps] = (into[apps] ?: 0L) + ms
    }

    /**
     * Paquet au premier plan à [now], ou null si aucun n'est connu. Entre la pause
     * d'une activité et la reprise de la suivante (quelques millisecondes), le
     * paquet tout juste mis en pause reste « devant » pendant [PAUSE_DEBOUNCE_MS] :
     * l'écran de pause ne clignote pas lors d'un changement d'écran dans l'appli.
     */
    fun foregroundPackage(now: Long): String? = justPaused(now) ?: current

    private fun justPaused(now: Long): String? = lastPausedPkg?.takeIf {
        (current == null || promoted) &&
            now - lastPausedAt in 0 until (if (promoted && isEmergency(it)) EMERGENCY_CLOSED_MS else PAUSE_DEBOUNCE_MS)
    }

    /**
     * Toutes les applis à l'écran, celle de devant d'abord, sans délai : tant que l'une d'elles est
     * un écran d'urgence, rien ne doit être recouvert (règle n° 3).
     */
    fun onScreen(now: Long): List<String> {
        val front = foregroundPackage(now) ?: return emptyList()
        if (screenOff) return listOf(front)
        val gone = goneEmergency?.takeIf { now - goneEmergencyAt in 0 until EMERGENCY_CLOSED_MS }
        return (listOf(front) + listOfNotNull(current) + beside.keys + listOfNotNull(gone)).distinct()
    }

    /** État brut pour la reprise du composeur, sans les tolérances anti-clignotement. */
    fun onScreenNow(): List<String> {
        val front = current ?: return emptyList()
        return if (screenOff) listOf(front) else (listOf(front) + beside.keys).distinct()
    }

    /**
     * Applis à l'écran À CÔTÉ de [foregroundPackage] depuis [BESIDE_SETTLE_MS] au moins : lors d'un
     * simple changement d'appli, l'ancienne n'est parfois mise en pause qu'un instant après.
     */
    fun besides(now: Long): List<String> =
        onScreen(now).drop(1).filter { pkg -> beside[pkg]?.let { now - it.since >= BESIDE_SETTLE_MS } ?: (pkg == current) }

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

    /** Temps du jour par ensemble d'applis à l'écran à [now], session en cours comprise (limites communes). */
    fun usageByScreen(now: Long): Map<Set<String>, Long> {
        val out = HashMap(usage)
        val pkg = current
        if (pkg != null && sessionStart != NONE) add(out, onScreen(pkg), now)
        return out
    }

    /**
     * Temps d'usage du jour par paquet à [now], session en cours comprise. Deux applis côte à côte
     * comptent chacune : ne pas additionner ces temps (voir [usageByScreen]).
     */
    fun usageSnapshot(now: Long): Map<String, Long> {
        val out = HashMap<String, Long>()
        for ((apps, ms) in usageByScreen(now)) for (pkg in apps) out[pkg] = (out[pkg] ?: 0L) + ms
        return out
    }

    companion object {
        private const val NONE = Long.MIN_VALUE
        const val PAUSE_DEBOUNCE_MS = 500L
        const val BESIDE_SETTLE_MS = 1_000L

        /**
         * Entre le composeur et l'écran d'appel, ou si Android relance le composeur en écran
         * partagé, il peut s'écouler un instant pendant lequel seule l'autre moitié de l'écran est
         * « reprise » : l'écran d'urgence compte encore comme affiché. Le retour à l'accueil et
         * l'écran éteint y mettent fin tout de suite.
         */
        const val EMERGENCY_CLOSED_MS = 5_000L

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
            23, 24 -> Type.STOPPED   // ACTIVITY_STOPPED, ACTIVITY_DESTROYED (API 29)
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
