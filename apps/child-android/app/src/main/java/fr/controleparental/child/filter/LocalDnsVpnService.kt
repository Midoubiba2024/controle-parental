package fr.controleparental.child.filter

import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.OsConstants
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.service.SupervisionService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.time.Instant

/**
 * LOT 4 / 13b — VpnService LOCAL : résolveur DNS filtrant (C1/C2/C3/C4/C7).
 *
 * ================================ LIGNE ROUGE ================================
 * Ce VPN est STRICTEMENT LOCAL. Il n'intercepte QUE les requêtes DNS adressées
 * à son résolveur virtuel, décide par NOM DE DOMAINE (DnsResolverCore), puis
 * relaie les requêtes autorisées à un résolveur public. Il n'y a :
 *   * AUCUN serveur distant propriétaire (pas de proxy, pas de tunnel) ;
 *   * AUCUN déchiffrement TLS, AUCUN MITM, AUCUNE inspection de contenu ;
 *   * AUCUNE capture d'adresse complète — on ne lit que le nom demandé dans la
 *     requête DNS, pour le filtrer et le journaliser en MÉTADONNÉE.
 * ============================================================================
 *
 * TRANSPARENCE : le VPN est visible (icône clé d'Android + notification dédiée
 * qui dit l'état réel : actif, ou contourné par le « DNS privé »). Une coupure
 * (onRevoke) est signalée au parent ET à l'enfant, avec un bouton « Réactiver ».
 *
 * Seules les adresses du résolveur virtuel (IPv4 et IPv6) sont routées dans le
 * tunnel : tout le reste du trafic est inchangé (le 112 n'est jamais concerné).
 * Limites documentées dans docs/09 §Contournements.
 */
class LocalDnsVpnService : VpnService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var vpn: ParcelFileDescriptor? = null
    private val engine = DnsFilterEngine(FilterConfig.EMPTY)
    private val core = DnsResolverCore(engine, { query -> exchangeUpstream(query) })
    private lateinit var store: SupervisionStore
    private lateinit var filterClient: FilterClient
    private lateinit var cache: FilterCache

    private val writeLock = Any()
    private val pending = ArrayDeque<FilterClient.DomainEvent>()
    @Volatile private var logAllowed = false
    @Volatile private var askToBrowse = false
    @Volatile private var state = FilterState.ACTIVE

    override fun onCreate() {
        super.onCreate()
        store = SupervisionStore(this)
        filterClient = FilterClient(store)
        cache = FilterCache(this)
        // Démarrage avec la dernière config connue (hors ligne OK).
        filterClient.fromCache(cache)?.let { apply(it) }
    }

    private fun apply(config: FilterConfig) {
        engine.update(config)
        logAllowed = config.policy.logAllowed
        askToBrowse = config.policy.askToBrowse
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP || !store.isEnrolled) {
            // Arrêt EXPLICITE, ou appareil non enrôlé (désenrôlement, VPN always-on
            // relancé au boot après un retrait) : on ne filtre ni ne journalise plus,
            // et on ne veut plus relancer le filtrage au boot.
            synchronized(pending) { pending.clear() }
            FilterRuntime.reset()
            FilterNotifications.clearAll(this)
            runCatching { cache.revoked = false }
            // Démarré via startForegroundService (relance au boot) : honorer le
            // contrat de premier plan avant de s'arrêter, sinon le système plante l'app.
            if (intent?.action != ACTION_STOP) startForegroundSafely()
            store.filterDesired = false
            runCatching { ReinforcedEnforcer(this).setAlwaysOnVpn(false) }
            stopVpn(reportInactive = store.isEnrolled)
            return START_NOT_STICKY
        }
        startForegroundSafely()
        if (vpn == null) establish()
        return START_STICKY
    }

    private fun establish() {
        val pfd = runCatching {
            Builder()
                .setSession(getString(R.string.filter_vpn_session))
                .addAddress(VPN_ADDRESS, 32)
                .addDnsServer(VPN_DNS)
                .addRoute(VPN_DNS, 32)      // seul le résolveur virtuel entre dans le tunnel
                .setMtu(MTU)
                .setBlocking(true)
                .also { b ->
                    // IPv6 : le résolveur virtuel existe aussi en IPv6, pour qu'AUCUN
                    // serveur DNS (v4 ou v6) n'échappe au filtre. Si un appareil
                    // refuse cette configuration, on reste en IPv4 seul.
                    runCatching {
                        b.addAddress(VPN_ADDRESS6, 128)
                        b.addDnsServer(VPN_DNS6)
                        b.addRoute(VPN_DNS6, 128)
                    }
                    // Sans cela, une famille d'adresses absente du tunnel est BLOQUÉE
                    // pour toutes les applis (le reste du trafic doit passer intact).
                    runCatching { b.allowFamily(OsConstants.AF_INET); b.allowFamily(OsConstants.AF_INET6) }
                    b.allowBypass()
                    // Sinon Android considère la connexion comme « limitée » dès que le
                    // VPN tourne (mises à jour et sauvegardes suspendues).
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) b.setMetered(false)
                }
                .establish()
        }.getOrNull()

        if (pfd == null) {
            // Consentement non accordé (prepare non appelé) ou échec : on s'arrête
            // proprement. L'écran de filtrage propose de l'activer.
            stopVpn(reportInactive = false)
            return
        }
        vpn = pfd
        isRunning = true
        // Désenrôlé pendant l'établissement du tunnel (course avec le démontage) :
        // ne JAMAIS reposer filterDesired ni le VPN always-on.
        val deviceId = SupervisionStore.current.value?.deviceId
        if (!store.isEnrolled || deviceId == null) {
            store.filterDesired = false
            runCatching { ReinforcedEnforcer(this).setAlwaysOnVpn(false) }
            stopVpn(reportInactive = false)
            return
        }
        // Mémorise que le filtrage est voulu (relance au redémarrage / à la mise à
        // jour) et, en device owner, délègue la persistance au VPN permanent du système.
        store.filterDesired = true
        cache.revoked = false
        runCatching { ReinforcedEnforcer(this).setAlwaysOnVpn(true) }
        FilterRuntime.attach(deviceId, cache)
        FilterNotifications.clearAlert(this)
        refreshState(report = false)
        scope.launch { readLoop(pfd) }
        scope.launch { syncLoop() }
    }

    // --- Boucle de lecture du tunnel ----------------------------------------
    private suspend fun readLoop(pfd: ParcelFileDescriptor) {
        val input = FileInputStream(pfd.fileDescriptor)
        val output = FileOutputStream(pfd.fileDescriptor)
        val buffer = ByteArray(MTU)
        while (scope.isActive) {
            val n = runCatching { input.read(buffer) }.getOrNull() ?: break
            if (n <= 0) continue
            val packet = buffer.copyOf(n)          // copie avant réécriture du buffer
            scope.launch { handlePacket(packet, output) }
        }
    }

    private fun handlePacket(packet: ByteArray, output: FileOutputStream) {
        val dg = IpUdp.parse(packet, packet.size) ?: return   // ni UDP/IPv4 ni UDP/IPv6 : non servi
        if (dg.dstPort != 53) return                          // uniquement DNS
        val outcome = core.handle(dg.payload)
        outcome.response?.let { writeResponse(output, dg, it) }
        outcome.event?.let { record(it) }
    }

    /** Suites d'une décision : journal (métadonnées), derniers sites bloqués, notification. */
    private fun record(event: DnsResolverCore.Event) {
        // Aucune trace sans notification de supervision visible (LOT 12b) : ni journal
        // pour le parent, ni liste locale.
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        if (!SupervisionService.supervisionVisible(this)) return
        val now = System.currentTimeMillis()
        when (event.action) {
            DnsResolverCore.Action.ALLOWED -> if (logAllowed) enqueue(deviceId, event, now)
            DnsResolverCore.Action.REWRITTEN -> enqueue(deviceId, event, now)
            DnsResolverCore.Action.BLOCKED -> {
                val reason = event.reason ?: return
                // Résolveurs chiffrés / domaine canari : technique, ni journal ni alerte.
                if (reason == DnsFilterEngine.BlockReason.BYPASS) return
                enqueue(deviceId, event, now)
                // Liste des sites bloqués et alerte : seulement si le parent a permis
                // à l'enfant de demander l'accès (sinon rien de tout cela).
                if (askToBrowse && FilterRuntime.recordBlock(event.host, reason, event.category, now) &&
                    FilterRuntime.notifyPolicy.shouldNotify(SiteName.of(event.host), reason, event.category, askToBrowse, now)
                ) {
                    FilterNotifications.showBlocked(this, FilterRuntime.recentBlocks.list().map { it.site })
                }
            }
        }
    }

    /**
     * Échange avec le résolveur public (sockets PROTÉGÉS : ils sortent du tunnel,
     * pas de boucle). Si la réponse UDP est TRONQUÉE (TC=1), la requête est
     * rejouée en TCP vers l'amont : le client reçoit la réponse complète sans
     * avoir à ouvrir lui-même une connexion TCP vers le résolveur virtuel (non
     * servie — voir docs/09).
     */
    private fun exchangeUpstream(query: ByteArray): ByteArray? {
        val udp = exchangeUdp(query, Config.dnsUpstream)
            ?: exchangeUdp(query, UPSTREAM_FALLBACK)
            ?: return null
        if (DnsPacket.isTruncated(udp)) forwardTcp(query)?.let { return it }
        return udp
    }

    private fun exchangeUdp(query: ByteArray, server: String): ByteArray? = runCatching {
        DatagramSocket().use { sock ->
            protect(sock)
            sock.soTimeout = UPSTREAM_TIMEOUT_MS
            val addr = InetSocketAddress(InetAddress.getByName(server), 53)
            sock.connect(addr)                         // n'accepte que les réponses de ce serveur
            sock.send(DatagramPacket(query, query.size, addr))
            val resp = ByteArray(MAX_DNS)
            val dp = DatagramPacket(resp, resp.size)
            sock.receive(dp)
            resp.copyOf(dp.length)
        }
    }.getOrNull()

    /** Rejoue une requête en DNS-over-TCP (préfixe de longueur 2 octets) via un socket protégé. */
    private fun forwardTcp(query: ByteArray): ByteArray? = runCatching {
        java.net.Socket().use { sock ->
            // Défense en profondeur : l'upstream (hors route /32 du résolveur virtuel)
            // sort déjà du tunnel ; un échec de protect ne doit pas annuler le relais.
            runCatching { protect(sock) }
            sock.soTimeout = UPSTREAM_TIMEOUT_MS
            sock.connect(InetSocketAddress(InetAddress.getByName(Config.dnsUpstream), 53), UPSTREAM_TIMEOUT_MS)
            val out = sock.getOutputStream()
            out.write((query.size ushr 8) and 0xFF); out.write(query.size and 0xFF)
            out.write(query); out.flush()
            val ins = sock.getInputStream()
            val hi = ins.read(); val lo = ins.read()
            if (hi < 0 || lo < 0) return@use null
            val len = (hi shl 8) or lo
            if (len <= 0 || len > MAX_DNS) return@use null
            val resp = ByteArray(len)
            var read = 0
            while (read < len) {
                val n = ins.read(resp, read, len - read)
                if (n < 0) break
                read += n
            }
            if (read == len) resp else null
        }
    }.getOrNull()

    private fun writeResponse(output: FileOutputStream, dg: IpUdp.Datagram, dnsPayload: ByteArray) {
        // Réponse : du résolveur virtuel (dst d'origine) vers le client (src d'origine).
        val pkt = IpUdp.build(dg.dstIp, 53, dg.srcIp, dg.srcPort, dnsPayload)
        runCatching { synchronized(writeLock) { output.write(pkt); output.flush() } }
    }

    private fun enqueue(deviceId: String, event: DnsResolverCore.Event, now: Long) {
        // Minimisation : un même site, pour une même action, une fois par fenêtre.
        if (!FilterRuntime.eventThrottle.shouldLog(event.host, event.action.wire, now)) return
        synchronized(pending) {
            if (pending.size >= MAX_BUFFER) pending.removeFirst()
            pending.addLast(
                FilterClient.DomainEvent(event.host, event.category, event.action.wire, Instant.ofEpochMilli(now).toString(), deviceId),
            )
        }
    }

    // --- Synchro politique + heartbeat + flush du journal -------------------
    private suspend fun syncLoop() {
        var tick = 0L
        while (scope.isActive) {
            val deviceId = SupervisionStore.current.value?.deviceId
            if (deviceId != null && store.isEnrolled) {
                val changed = refreshState(report = true)
                if (tick % SYNC_EVERY == 0L) {
                    runCatching { filterClient.syncAndCache(cache) }.getOrNull()?.let { apply(it) }
                    if (!changed) runCatching { filterClient.reportStatus(state, FilterRuntime.bypass.value?.reason) }
                }
                runCatching { flushEvents() }
                runCatching { FilterRuntime.persist(deviceId, cache) }
            } else {
                // Désenrôlé : le journal en attente appartient à l'ancien enfant.
                synchronized(pending) { pending.clear() }
            }
            tick++
            delay(FLUSH_EVERY_MS)
        }
    }

    /**
     * Relève le réglage « DNS privé » du téléphone et met l'état à jour (actif /
     * contourné). Un changement est dit TOUT DE SUITE à l'enfant (notification) et,
     * si [report], au parent. Renvoie vrai si l'état a changé.
     */
    private fun refreshState(report: Boolean): Boolean {
        val bypass = runCatching { PrivateDnsProbe.detect(this) }.getOrNull()
        engine.setPrivateDnsHost(bypass?.host)
        FilterRuntime.setBypass(bypass)
        val next = FilterState.of(running = true, bypass = bypass)
        if (next == state) return false
        state = next
        FilterNotifications.updateStatus(this, next)
        if (next == FilterState.BYPASSED) FilterNotifications.showBypassed(this) else FilterNotifications.clearAlert(this)
        if (report) scope.launch { runCatching { filterClient.reportStatus(next, bypass?.reason) } }
        return true
    }

    private suspend fun flushEvents() {
        val batch: List<FilterClient.DomainEvent>
        synchronized(pending) {
            if (pending.isEmpty()) return
            batch = pending.toList(); pending.clear()
        }
        val ok = filterClient.logDomainEvents(batch)
        if (!ok) synchronized(pending) {           // remet en tête en cas d'échec réseau
            batch.asReversed().forEach { if (pending.size < MAX_BUFFER) pending.addFirst(it) }
        }
    }

    // --- Cycle de vie / transparence ----------------------------------------
    override fun onRevoke() {
        // L'utilisateur (ou un autre VPN) a coupé notre VPN. ANTI-CONTOURNEMENT
        // TRANSPARENT (C9) : on le signale au parent et à l'enfant, jamais en secret.
        // filterDesired RESTE vrai : le filtrage est toujours voulu, il repartira au
        // prochain redémarrage si le consentement VPN d'Android existe encore, ou dès
        // que l'enfant touche « Réactiver ».
        runCatching { cache.revoked = true }
        // Hors du scope du service (annulé juste après) : la coupure doit remonter.
        val client = filterClient
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { client.reportStatus(FilterState.OFF, revokedNow = true) }
        }
        if (store.isEnrolled) FilterNotifications.showOff(this, askedByParent = false)
        stopVpn(reportInactive = false)
        super.onRevoke()
    }

    override fun onDestroy() {
        isRunning = false
        scope.cancel()
        runCatching { vpn?.close() }
        vpn = null
        super.onDestroy()
    }

    private fun stopVpn(reportInactive: Boolean) {
        if (reportInactive) {
            val client = filterClient
            CoroutineScope(Dispatchers.IO).launch { runCatching { client.reportStatus(FilterState.OFF) } }
        }
        runCatching { vpn?.close() }
        vpn = null
        isRunning = false
        stopSelf()
    }

    private fun startForegroundSafely() {
        val notif = FilterNotifications.status(this, state)
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(FilterNotifications.ID_STATUS, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(FilterNotifications.ID_STATUS, notif)
            }
        }
    }

    companion object {
        const val ACTION_STOP = "fr.controleparental.child.filter.STOP"
        private const val VPN_ADDRESS = "10.111.0.2"
        private const val VPN_DNS = "10.111.0.1"
        // Adresses locales uniques (fd00::/8), jamais routées sur Internet.
        private const val VPN_ADDRESS6 = "fd66:696c:7472::2"
        private const val VPN_DNS6 = "fd66:696c:7472::1"
        private const val MTU = 1500
        /** Taille maximale d'une réponse amont lue (au-delà : tronquée par le résolveur). */
        private const val MAX_DNS = 4096
        private const val UPSTREAM_TIMEOUT_MS = 4_000
        /** Second résolveur du même service (Quad9), essayé si le premier ne répond pas. */
        private const val UPSTREAM_FALLBACK = "149.112.112.112"
        private const val FLUSH_EVERY_MS = 30_000L
        private const val SYNC_EVERY = 4L          // ~2 min (4 × 30 s)
        private const val MAX_BUFFER = 500

        /**
         * État RÉEL du tunnel dans ce processus (true une fois `establish()` réussi),
         * lu par « mes données » pour ne pas afficher un état figé (transparence).
         */
        @Volatile
        var isRunning: Boolean = false
            private set

        /** Démarre le service (le consentement VpnService.prepare doit être accordé). */
        fun start(context: Context) {
            val intent = Intent(context, LocalDnsVpnService::class.java)
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
                else context.startService(intent)
            }
        }

        fun stop(context: Context) {
            runCatching {
                context.startService(Intent(context, LocalDnsVpnService::class.java).setAction(ACTION_STOP))
            }
        }

        /**
         * Relance le filtrage après un redémarrage ou une mise à jour de l'app, s'il
         * est toujours VOULU (il a été activé, et n'a pas été arrêté par un
         * désenrôlement — une coupure par l'enfant ou par un autre VPN ne retire pas
         * cette volonté). En device owner, le VPN permanent du système a déjà relancé
         * le tunnel ; cet appel sert le mode Standard.
         *
         * Android ne permet de démarrer un VPN sans geste de l'utilisateur QUE si son
         * consentement existe encore (prepare == null). Sinon on ne peut rien forcer :
         * l'enfant reçoit la notification « Réactiver », et le parent voit « coupé ».
         * Tout est best-effort : ne doit jamais faire planter l'appelant.
         */
        fun restartIfDesired(context: Context) {
            val store = SupervisionStore(context)
            if (!store.isEnrolled || !store.filterDesired) return
            val needsConsent = runCatching { VpnService.prepare(context) }.getOrNull() != null
            if (needsConsent) {
                runCatching { FilterNotifications.showOff(context, askedByParent = false) }
                return
            }
            start(context)
        }
    }
}
