package fr.controleparental.child.filter

/**
 * LOT 23 — Surveillance de VIVACITÉ du tunnel, PURE (aucune dépendance Android,
 * testée en JVM : TunnelHealthPolicyTest).
 *
 * Incident du 10/12/2026 : le tunnel restait établi (icône clé présente), mais plus
 * aucune résolution DNS n'aboutissait — un « trou noir » pour TOUT l'appareil
 * jusqu'au redémarrage. Avant le LOT 23, rien ne surveillait que le tunnel SERVAIT
 * encore : la veille ne regardait que « établi ou pas ».
 *
 * Toutes les durées sont en temps ÉVEILLÉ ([AwakeClock]) : un téléphone qui dort n'est
 * pas une panne. Si Android a gelé l'application entière, la veille a été gelée avec le
 * fil de lecture : elle ne conclut rien à son premier passage ([monitorWasFrozen]).
 *
 * Le service relève des FAITS toutes les [CHECK_EVERY_MS] ; cette politique décide :
 *   * boucle de lecture figée → relancer un fil de lecture sur le même tunnel ; boucle
 *     morte (sortie sur erreurs) → reconstruire le tunnel (fermer + rétablir, le
 *     consentement existe) ([loopRepair]) ; au-delà de [MAX_LOOP_REBUILDS] réparations en
 *     [LOOP_REBUILD_WINDOW_MS], SUSPENDRE ;
 *   * amont muet (au moins [MIN_FAILURES] échecs complets, aucune réponse depuis
 *     [UPSTREAM_DOWN_MS]) ALORS QUE le réseau d'origine a un Internet validé par
 *     Android → reconstruire une fois ; si rien ne revient après [REBUILD_GRACE_MS],
 *     SUSPENDRE le filtrage — de façon VISIBLE (enfant prévenu, parent informé) — plutôt
 *     que de couper Internet ; le service réessaie ensuite périodiquement ;
 *   * réseau d'origine sans Internet validé : rien (le téléphone est hors ligne, le
 *     filtre n'y est pour rien) ;
 *   * « Bloquer les connexions sans VPN » : suspendre couperait tout ; on se contente
 *     de reconstruire, au plus toutes les [LOCKDOWN_REBUILD_EVERY_MS].
 *
 * Aucune suspension n'est silencieuse : c'est le service qui l'annonce (invariants a/b).
 */
object TunnelHealthPolicy {

    const val CHECK_EVERY_MS = 15_000L
    /** La boucle de lecture « bat » au moins toutes les POLL_MS (1 s) ; au-delà, elle est figée. */
    const val LOOP_STALE_MS = 10_000L
    /** Veille en retard de plus que cela sur sa cadence : elle a été gelée, elle aussi. */
    const val MONITOR_LATE_MS = 5_000L
    const val MIN_FAILURES = 3
    const val UPSTREAM_DOWN_MS = 30_000L
    /** Après une reconstruction pour l'amont, délai laissé avant de conclure à l'échec. */
    const val REBUILD_GRACE_MS = 20_000L
    const val MAX_LOOP_REBUILDS = 3
    const val LOOP_REBUILD_WINDOW_MS = 10 * 60_000L
    const val LOCKDOWN_REBUILD_EVERY_MS = 2 * 60_000L

    data class Facts(
        val nowMs: Long,
        /** Le fil de lecture n'est pas sorti de sa boucle. */
        val loopAlive: Boolean,
        /** Temps éveillé écoulé depuis le dernier « battement » de la boucle de lecture. */
        val loopSilentMs: Long,
        /** Temps éveillé écoulé depuis la fin du passage précédent de la veille. */
        val monitorRestMs: Long,
        /** Dernière réponse valable de l'amont (ou début de l'épisode). */
        val upstreamOkMs: Long,
        /** Échecs COMPLETS (aucun serveur n'a répondu) depuis. */
        val upstreamFailures: Int,
        /** Un réseau d'origine (Wi-Fi, données mobiles) a un Internet validé par Android. */
        val underlyingValidated: Boolean,
        /** « Bloquer les connexions sans VPN » est actif pour notre VPN. */
        val lockdown: Boolean,
        /** Reconstruction faite pour l'amont dans l'épisode en cours (null : aucune). */
        val upstreamRebuildAtMs: Long?,
        /** Reconstructions pour boucle morte dans la fenêtre [LOOP_REBUILD_WINDOW_MS]. */
        val recentLoopRebuilds: Int,
    )

    enum class Action {
        /** Tout va bien. */
        OK,
        /** Doute sur l'amont : l'interroger nous-mêmes (requête technique, sans nom de site). */
        PROBE,
        /** Boucle de lecture morte ou figée : reconstruire le tunnel. */
        REBUILD_LOOP,
        /** Amont muet alors qu'Internet marche : reconstruire le tunnel (une fois). */
        REBUILD_UPSTREAM,
        /** Échec persistant : suspendre VISIBLEMENT le filtrage, réessayer plus tard. */
        SUSPEND,
    }

    /** LOT 23b — Comment réparer une boucle de lecture défaillante. */
    enum class LoopRepair {
        /** Fil vivant mais figé : un nouveau fil sur le MÊME tunnel (réseau inchangé). */
        RESTART_READER,
        /** Fil sorti sur erreurs de lecture : descripteur suspect, nouveau tunnel. */
        REESTABLISH,
    }

    /**
     * Boucle figée (le fil n'est pas sorti) : le descripteur est sain, seul le fil est
     * bloqué — on relance un fil, sans rétablir le VPN (une bascule d'interface coupe un
     * instant la résolution de noms de tout le téléphone). Boucle sortie après une série
     * d'erreurs de lecture : le descripteur est suspect, on rétablit le tunnel.
     */
    fun loopRepair(loopAlive: Boolean): LoopRepair = if (loopAlive) LoopRepair.RESTART_READER else LoopRepair.REESTABLISH

    fun loopHealthy(f: Facts): Boolean = f.loopAlive && f.loopSilentMs in 0 until LOOP_STALE_MS

    /**
     * La veille passe bien après l'heure prévue : Android avait gelé l'application, fil de
     * lecture compris. Son silence ne prouve rien ; le passage suivant, à l'heure, tranchera.
     */
    fun monitorWasFrozen(f: Facts): Boolean = f.monitorRestMs >= CHECK_EVERY_MS + MONITOR_LATE_MS

    fun upstreamDown(f: Facts): Boolean =
        f.upstreamFailures >= MIN_FAILURES && f.nowMs - f.upstreamOkMs >= UPSTREAM_DOWN_MS

    fun decide(f: Facts): Action {
        if (!loopHealthy(f)) {
            if (f.loopAlive && monitorWasFrozen(f)) return Action.OK
            return if (f.recentLoopRebuilds < MAX_LOOP_REBUILDS || f.lockdown) Action.REBUILD_LOOP else Action.SUSPEND
        }
        if (!upstreamDown(f)) {
            // Des échecs récents sans preuve suffisante : on vérifie nous-mêmes, sans attendre
            // que l'enfant réessaie. Sans aucun échec (ou sans trafic), rien : pas de requête inutile.
            return if (f.upstreamFailures > 0 && f.underlyingValidated) Action.PROBE else Action.OK
        }
        if (!f.underlyingValidated) return Action.OK
        val rebuiltAt = f.upstreamRebuildAtMs ?: return Action.REBUILD_UPSTREAM
        val since = f.nowMs - rebuiltAt
        if (f.lockdown) return if (since >= LOCKDOWN_REBUILD_EVERY_MS) Action.REBUILD_UPSTREAM else Action.PROBE
        return if (since < REBUILD_GRACE_MS) Action.PROBE else Action.SUSPEND
    }
}

/**
 * LOT 23 — Erreurs de LECTURE du tunnel. Avant : une seule exception terminait la
 * boucle à jamais, tunnel toujours établi (trou noir DNS jusqu'au redémarrage), et
 * une lecture vide faisait tourner la boucle à vide. Désormais une erreur est
 * journalisée et la lecture reprend après une courte pause croissante ; seule une
 * série ininterrompue de [MAX_CONSECUTIVE] erreurs fait sortir la boucle — ce que la
 * surveillance voit aussitôt (boucle morte → reconstruction du tunnel).
 */
object ReadLoopPolicy {
    const val MAX_CONSECUTIVE = 20

    enum class Next { RETRY, GIVE_UP }

    /** [consecutive] : erreurs (ou lectures vides) d'affilée, celle-ci comprise. */
    fun onError(consecutive: Int): Next = if (consecutive >= MAX_CONSECUTIVE) Next.GIVE_UP else Next.RETRY

    /** Pause avant de relire : 10 ms, 20 ms, 40 ms… plafonnée à 500 ms (jamais de boucle à vide). */
    fun backoffMs(consecutive: Int): Long = (10L shl (consecutive - 1).coerceIn(0, 6)).coerceAtMost(500L)
}

/**
 * LOT 23 — Filtrage suspendu faute d'amont : quand réessayer ? Toutes les 30 s
 * pendant les 10 premières minutes, puis toutes les 2 min. Un changement de réseau
 * déclenche un essai sans attendre (le service le fait).
 */
object SuspensionRetry {
    const val FAST_MS = 30_000L
    const val SLOW_MS = 2 * 60_000L
    const val FAST_ATTEMPTS = 20

    fun delayMs(attempt: Int): Long = if (attempt < FAST_ATTEMPTS) FAST_MS else SLOW_MS
}
