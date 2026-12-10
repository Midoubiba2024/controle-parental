package fr.controleparental.child.filter

import java.net.InetAddress
import java.util.concurrent.Executor
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * LOT 23 — Échanges avec les résolveurs amont, PURS (aucune dépendance Android,
 * testés en JVM : DnsUpstreamTest). Le service fournit le transport (sockets
 * protégés) et l'exécuteur dédié ; ces classes décident de l'ORDRE, du PARALLÉLISME
 * et des DÉLAIS.
 *
 * Avant le LOT 23, Quad9 (2 s), puis son second serveur (2 s), puis le DNS du réseau
 * étaient essayés EN SÉRIE : quand Quad9 était filtré ou lent (box, réseau scolaire),
 * il fallait plus de 4 s pour atteindre le DNS du réseau, soit le délai d'abandon du
 * résolveur d'Android (~5 s) — les sites « ne marchaient plus ».
 */

/**
 * Course ÉCHELONNÉE entre serveurs : le premier est interrogé tout de suite ; chaque
 * [staggerMs] sans réponse valable (ou dès qu'un serveur échoue), le suivant l'est
 * aussi ; la première réponse valable l'emporte. Délai total borné à [deadlineMs],
 * bien en deçà de l'abandon du résolveur d'Android.
 *
 * Pas d'interrogation simultanée de TOUS les serveurs d'emblée : quand le premier
 * (Quad9) répond vite, la requête ne part nulle part ailleurs.
 */
class UpstreamRace(
    private val transport: Transport,
    private val executor: Executor,
    private val staggerMs: Long = STAGGER_MS,
    private val deadlineMs: Long = DEADLINE_MS,
) {
    /** Un échange avec UN serveur (délai propre au transport) : réponse brute, ou null. */
    fun interface Transport { fun exchange(query: ByteArray, server: InetAddress): ByteArray? }

    /**
     * [response] : réponse retenue ; [server] : celui qui l'a donnée ; [conclusive] : faux
     * si ce n'est qu'une réponse « de repli » (SERVFAIL, REFUSED…) faute de mieux.
     */
    class Win(val response: ByteArray, val server: InetAddress, val conclusive: Boolean)

    /**
     * Interroge [servers] dans l'ordre, en course échelonnée. [valid] : la réponse est
     * bien LA réponse à la requête (sinon elle est ignorée). [conclusive] : elle clôt
     * la course (réponse ou « n'existe pas ») ; une réponse valable mais non concluante
     * n'est rendue que si aucun serveur ne fait mieux. Null : aucune réponse valable.
     */
    fun exchange(
        query: ByteArray,
        servers: List<InetAddress>,
        valid: (ByteArray) -> Boolean,
        conclusive: (ByteArray) -> Boolean = ::isConclusive,
        /** Issue de chaque serveur interrogé (diagnostic, sans contenu de requête). */
        report: ((InetAddress, String) -> Unit)? = null,
    ): Win? {
        if (servers.isEmpty()) return null
        val done = LinkedBlockingQueue<Pair<Int, ByteArray?>>()
        val start = System.nanoTime()
        fun elapsedMs() = (System.nanoTime() - start) / 1_000_000
        var launched = 0
        var finished = 0
        var lastLaunchMs = 0L
        var fallback: Win? = null
        fun launch() {
            val i = launched++
            lastLaunchMs = elapsedMs()
            val server = servers[i]
            try {
                executor.execute {
                    val r = try { transport.exchange(query, server) } catch (_: Exception) { null }
                    done.offer(i to r)
                }
            } catch (_: RejectedExecutionException) {
                done.offer(i to null)                // exécuteur saturé : cet essai compte comme un échec
            }
        }
        launch()
        while (true) {
            val now = elapsedMs()
            val left = deadlineMs - now
            if (left <= 0) return fallback
            val wait = if (launched < servers.size) (lastLaunchMs + staggerMs - now).coerceIn(0, left) else left
            val r = done.poll(wait, TimeUnit.MILLISECONDS)
            if (r == null) {
                if (launched < servers.size) launch()  // pas de réponse à temps : on lance le suivant
                continue
            }
            finished++
            val resp = r.second
            report?.invoke(servers[r.first], when {
                resp == null -> "aucune réponse"
                !valid(resp) -> "réponse étrangère ignorée"
                else -> "rcode ${DnsPacket.rcode(resp)}"
            })
            if (resp != null && valid(resp)) {
                val win = Win(resp, servers[r.first], conclusive(resp))
                if (win.conclusive) return win
                if (fallback == null) fallback = win
            }
            if (launched < servers.size) launch()      // échec : le suivant tout de suite
            else if (finished == launched) return fallback
        }
    }

    companion object {
        /** Délai avant d'interroger aussi le serveur suivant. */
        const val STAGGER_MS = 300L
        /** Délai total d'une course (le résolveur d'Android abandonne vers 5 s). */
        const val DEADLINE_MS = 2_500L
        /** Délai d'un échange avec un serveur (UDP, et TCP pour une réponse tronquée). */
        const val PER_SERVER_TIMEOUT_MS = 1_500

        /** Réponse ou « n'existe pas » : la question est tranchée. */
        fun isConclusive(resp: ByteArray): Boolean {
            val rc = DnsPacket.rcode(resp)
            return rc == DnsPacket.RCODE_OK || rc == DnsPacket.RCODE_NXDOMAIN
        }
    }
}

/**
 * Ordre d'interrogation des serveurs amont : le DERNIER qui a répondu passe en tête
 * (pendant [preferForMs] au plus, pour revenir ensuite à Quad9 et à son blocage des
 * sites malveillants), puis l'ordre par défaut : Quad9, son second serveur, les DNS du
 * réseau. Oublié dès que le réseau change (Wi-Fi ↔ données mobiles).
 */
class UpstreamOrder(private val clock: () -> Long, private val preferForMs: Long = PREFER_FOR_MS) {
    @Volatile private var preferred: InetAddress? = null
    @Volatile private var preferredAt = 0L

    fun order(defaults: List<InetAddress>): List<InetAddress> {
        val p = preferred ?: return defaults
        val age = clock() - preferredAt
        if (age < 0 || age >= preferForMs || p !in defaults || defaults.firstOrNull() == p) return defaults
        return listOf(p) + defaults.filter { it != p }
    }

    fun onAnswered(server: InetAddress) {
        preferred = server
        preferredAt = clock()
    }

    fun forget() { preferred = null }

    companion object {
        const val PREFER_FOR_MS = 10 * 60_000L

        /**
         * Serveurs candidats, sans doublon : [primary], [secondary], puis ceux du réseau
         * d'origine ([network]) qui ne sont pas notre propre résolveur virtuel ([isOwn]).
         */
        fun candidates(
            primary: InetAddress?, secondary: InetAddress?, network: List<InetAddress>, isOwn: (InetAddress) -> Boolean,
        ): List<InetAddress> {
            val out = ArrayList<InetAddress>(2 + network.size)
            for (a in listOfNotNull(primary, secondary) + network) if (a !in out && !isOwn(a)) out.add(a)
            return out
        }
    }
}

/**
 * Santé de l'amont, vue par le résolveur : date de la dernière réponse valable et
 * nombre d'échecs COMPLETS (aucun serveur n'a répondu) depuis. Partagé entre les
 * fils d'exécution ; lu par la surveillance de vivacité ([TunnelHealthPolicy]).
 */
class UpstreamHealth(private val clock: () -> Long) {
    /** Dernière réponse valable de l'amont, ou début de l'épisode ([restart]). */
    @Volatile var lastOkAt: Long = clock()
        private set
    @Volatile var lastFailureAt: Long = 0L
        private set
    private val failures = AtomicInteger(0)

    val failuresSinceOk: Int get() = failures.get()

    fun onAnswer() {
        lastOkAt = clock()
        failures.set(0)
    }

    fun onFailure() {
        lastFailureAt = clock()
        failures.incrementAndGet()
    }

    /** Nouveau tunnel ou nouveau réseau : on repart de zéro (sans présumer d'une panne). */
    fun restart() {
        lastOkAt = clock()
        failures.set(0)
    }
}
