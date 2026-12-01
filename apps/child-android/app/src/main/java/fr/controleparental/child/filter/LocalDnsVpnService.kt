package fr.controleparental.child.filter

import android.app.PendingIntent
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
import fr.controleparental.child.ui.FilterActivity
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
import java.util.concurrent.Semaphore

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
 * qui dit l'état réel : actif, en pause, contourné). Une coupure (onRevoke) est
 * signalée au parent ET à l'enfant, avec un bouton « Réactiver ».
 *
 * DNS privé « strict » (Android 9+) : le système exige alors du DNS sur TLS vers
 * le fournisseur choisi, que notre résolveur ne sert pas ; garder le tunnel
 * rendrait toute résolution impossible (plus d'Internet). Le filtrage est donc
 * SUSPENDU, visiblement, et repart quand le réglage revient sur « Automatique »
 * ou « Désactivé » (FilterWatchdog). Exception : avec « Bloquer les connexions
 * sans VPN », arrêter le tunnel couperait tout ; on le garde et on alerte.
 *
 * Seules les adresses du résolveur virtuel (IPv4 et IPv6) sont routées dans le
 * tunnel : tout le reste du trafic est inchangé (le 112 n'est jamais concerné).
 * Limites documentées dans docs/09 §7.3.
 */
class LocalDnsVpnService : VpnService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var vpn: ParcelFileDescriptor? = null
    private val engine = DnsFilterEngine(FilterConfig.EMPTY)
    // Réponses jusqu'à MAX_DNS octets renvoyées entières (MTU du tunnel relevé en
    // conséquence) : pas de « réponse tronquée » qui forcerait un repli TCP non servi.
    private val core = DnsResolverCore(engine, { query -> exchangeUpstream(query) }, maxPayload = MAX_DNS)
    private lateinit var store: SupervisionStore
    private lateinit var filterClient: FilterClient
    private lateinit var cache: FilterCache

    private val writeLock = Any()
    private val pending = ArrayDeque<FilterClient.DomainEvent>()
    /** Requêtes DNS traitées en même temps (chacune peut attendre l'amont) : au-delà, SERVFAIL. */
    private val inflight = Semaphore(MAX_INFLIGHT)
    @Volatile private var logAllowed = false
    @Volatile private var askToBrowse = false
    @Volatile private var paused = false
    @Volatile private var state = FilterState.ACTIVE
    /** Serveurs DNS du réseau d'origine : dernier recours si Quad9 est injoignable. */
    @Volatile private var underlyingDns: List<InetAddress> = emptyList()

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
        val nowPaused = !config.policy.enabled
        if (nowPaused != paused) {
            paused = nowPaused
            // Pause / reprise décidée par le parent : la notification et le parent le savent.
            if (vpn != null) refreshState(report = true)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP || !store.isEnrolled) {
            // Arrêt EXPLICITE, ou appareil non enrôlé (désenrôlement, VPN always-on
            // relancé au boot après un retrait) : on ne filtre ni ne journalise plus,
            // et on ne veut plus relancer le filtrage au boot.
            synchronized(pending) { pending.clear() }
            FilterRuntime.reset()
            FilterNotifications.clearAll(this)
            runCatching { cache.revoked = false; cache.suspendedPrivateDns = false }
            // Démarré via startForegroundService (relance au boot) : honorer le
            // contrat de premier plan avant de s'arrêter, sinon le système plante l'app.
            if (intent?.action != ACTION_STOP) startForegroundSafely()
            store.filterDesired = false
            runCatching { ReinforcedEnforcer(this).setAlwaysOnVpn(false) }
            stopVpn(reportInactive = store.isEnrolled)
            return START_NOT_STICKY
        }
        startForegroundSafely()
        if (vpn == null) {
            // DNS privé strict déjà réglé : établir le tunnel couperait Internet.
            val bypass = runCatching { PrivateDnsProbe.detect(this) }.getOrNull()
            if (PrivateDnsPolicy.shouldSuspend(bypass, lockdown())) {
                suspendForPrivateDns()
                return START_NOT_STICKY
            }
            establish()
        }
        return START_STICKY
    }

    /** « Bloquer les connexions sans VPN » est actif pour notre VPN (Android 10+). */
    private fun lockdown(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && runCatching { isLockdownEnabled }.getOrDefault(false)

    /**
     * Construit le tunnel. [withIpv6] : le résolveur virtuel existe aussi en IPv6,
     * pour qu'AUCUN serveur DNS (v4 ou v6) n'échappe au filtre.
     */
    private fun buildTunnel(withIpv6: Boolean): ParcelFileDescriptor? {
        val b = Builder()
            .setSession(getString(R.string.filter_vpn_session))
            .addAddress(VPN_ADDRESS, 32)
            .addDnsServer(VPN_DNS)
            .addRoute(VPN_DNS, 32)          // seul le résolveur virtuel entre dans le tunnel
            .setMtu(MTU)
            .setBlocking(true)
        if (withIpv6) {
            b.addAddress(VPN_ADDRESS6, 128)
            b.addDnsServer(VPN_DNS6)
            b.addRoute(VPN_DNS6, 128)
        }
        // Sans cela, une famille d'adresses absente du tunnel est BLOQUÉE pour toutes
        // les applis (indispensable en repli IPv4 seul : IPv6 doit continuer de passer).
        b.allowFamily(OsConstants.AF_INET)
        b.allowFamily(OsConstants.AF_INET6)
        b.allowBypass()
        // Sinon Android considère la connexion comme « limitée » dès que le VPN tourne
        // (mises à jour et sauvegardes suspendues).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) b.setMetered(false)
        // Bouton « réglages » de la fiche VPN d'Android → notre écran de filtrage.
        b.setConfigureIntent(
            PendingIntent.getActivity(this, 0, FilterActivity.intent(this, null), PendingIntent.FLAG_IMMUTABLE),
        )
        return b.establish()
    }

    private fun establish() {
        // Repli IPv4 seul si l'appareil refuse la configuration IPv6. establish()
        // renvoie null (sans exception) quand le consentement manque : les deux essais
        // échouent alors de la même façon.
        val pfd = runCatching { buildTunnel(withIpv6 = true) }.getOrNull()
            ?: runCatching { buildTunnel(withIpv6 = false) }.getOrNull()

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
        cache.suspendedPrivateDns = false
        runCatching { ReinforcedEnforcer(this).setAlwaysOnVpn(true) }
        FilterRuntime.attach(deviceId, cache)
        FilterNotifications.clearAlert(this)
        refreshState(report = true, force = true)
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
            // DNS sur TCP (53) ou DoT opportuniste (853) vers notre résolveur : non
            // servis. Un RST immédiat fait revenir le système à l'UDP sans attendre.
            val syn = IpTcp.parseSyn(packet, n)
            if (syn != null) {
                if (syn.dstPort == 53 || syn.dstPort == 853) writePacket(output, IpTcp.buildRst(syn))
                continue
            }
            if (!inflight.tryAcquire()) {
                rejectBusy(packet, output)
                continue
            }
            scope.launch {
                try { handlePacket(packet, output) } finally { inflight.release() }
            }
        }
    }

    /** Trop de requêtes en attente de l'amont : SERVFAIL immédiat (le client réessaiera). */
    private fun rejectBusy(packet: ByteArray, output: FileOutputStream) {
        val dg = IpUdp.parse(packet, packet.size) ?: return
        if (dg.dstPort != 53) return
        val q = DnsPacket.parseQuestion(dg.payload) ?: return
        writeResponse(output, dg, DnsPacket.buildServFail(dg.payload, q))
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
                val block = event.block ?: return
                // Résolveurs chiffrés / domaine canari : technique, ni journal ni alerte.
                if (block.reason == DnsFilterEngine.BlockReason.BYPASS) return
                enqueue(deviceId, event, now)
                // Liste des sites bloqués et alerte : seulement si le parent a permis
                // à l'enfant de demander l'accès (sinon rien de tout cela), et jamais
                // pour une adresse technique (publicité, traceur, logiciel malveillant).
                if (askToBrowse && FilterRuntime.recordBlock(event.host, block, now) &&
                    FilterRuntime.notifyPolicy.shouldNotify(RecentBlocks.requestTarget(event.host, block), block, askToBrowse, now)
                ) {
                    FilterNotifications.showBlocked(this, FilterRuntime.unseenBlocks)
                }
            }
        }
    }

    /**
     * Échange avec un résolveur (sockets PROTÉGÉS : ils sortent du tunnel, pas de
     * boucle) : Quad9, son second serveur, puis en dernier recours les serveurs DNS
     * du réseau d'origine (portail captif, réseau qui bloque les DNS publics). La
     * décision de filtrage est prise AVANT : le repli ne laisse rien passer de plus.
     * Une réponse UDP TRONQUÉE (TC=1) est rejouée en TCP vers le même serveur.
     */
    private fun exchangeUpstream(query: ByteArray): ByteArray? {
        val servers = ArrayList<InetAddress>(4)
        runCatching { servers.add(InetAddress.getByName(Config.dnsUpstream)) }
        runCatching { servers.add(InetAddress.getByName(UPSTREAM_FALLBACK)) }
        for (dns in underlyingDns) if (dns !in servers && !isOwnResolver(dns)) servers.add(dns)
        for (server in servers) {
            val udp = exchangeUdp(query, server) ?: continue
            if (DnsPacket.isTruncated(udp)) forwardTcp(query, server)?.let { return it }
            return udp
        }
        return null
    }

    private fun isOwnResolver(a: InetAddress): Boolean =
        a.hostAddress == VPN_DNS || a == runCatching { InetAddress.getByName(VPN_DNS6) }.getOrNull()

    private fun exchangeUdp(query: ByteArray, server: InetAddress): ByteArray? = runCatching {
        DatagramSocket().use { sock ->
            protect(sock)
            sock.soTimeout = UPSTREAM_TIMEOUT_MS
            val addr = InetSocketAddress(server, 53)
            sock.connect(addr)                         // n'accepte que les réponses de ce serveur
            sock.send(DatagramPacket(query, query.size, addr))
            val resp = ByteArray(MAX_DNS)
            val dp = DatagramPacket(resp, resp.size)
            sock.receive(dp)
            resp.copyOf(dp.length)
        }
    }.getOrNull()

    /** Rejoue une requête en DNS-over-TCP (préfixe de longueur 2 octets) via un socket protégé. */
    private fun forwardTcp(query: ByteArray, server: InetAddress): ByteArray? = runCatching {
        java.net.Socket().use { sock ->
            runCatching { protect(sock) }
            sock.soTimeout = UPSTREAM_TIMEOUT_MS
            sock.connect(InetSocketAddress(server, 53), UPSTREAM_TIMEOUT_MS)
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
        writePacket(output, IpUdp.build(dg.dstIp, 53, dg.srcIp, dg.srcPort, dnsPayload))
    }

    private fun writePacket(output: FileOutputStream, pkt: ByteArray) {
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

    // --- Synchro politique + battement + flush du journal --------------------
    private suspend fun syncLoop() {
        var tick = 0L
        while (scope.isActive) {
            val deviceId = SupervisionStore.current.value?.deviceId
            if (deviceId != null && store.isEnrolled) {
                val changed = refreshState(report = true)
                if (vpn == null) return               // suspendu (DNS privé) pendant ce tour
                if (tick % SYNC_EVERY == 0L) {
                    runCatching { filterClient.syncAndCache(cache) }.getOrNull()?.let { apply(it) }
                    if (!changed) runCatching { report(state) }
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

    private suspend fun report(s: FilterState, revokedNow: Boolean = false) {
        filterClient.reportStatus(s, notificationsBlocked = !FilterNotifications.canAlert(this), revokedNow = revokedNow)
    }

    /**
     * Relève le réglage « DNS privé » et l'état du réseau, puis met l'état à jour
     * (actif / en pause / contourné), ou SUSPEND le tunnel si le DNS privé strict le
     * rendrait inutilisable. Un changement est dit TOUT DE SUITE à l'enfant
     * (notification) et, si [report], au parent. Renvoie vrai si l'état a changé.
     */
    private fun refreshState(report: Boolean, force: Boolean = false): Boolean {
        val bypass = runCatching { PrivateDnsProbe.detect(this) }.getOrNull()
        underlyingDns = runCatching { PrivateDnsProbe.underlyingDnsServers(this) }.getOrDefault(underlyingDns)
        if (PrivateDnsPolicy.shouldSuspend(bypass, lockdown())) {
            suspendForPrivateDns()
            return true
        }
        engine.setPrivateDnsHost(bypass?.host)
        FilterRuntime.setBypass(bypass)
        val next = FilterState.of(running = true, paused = paused, bypass = bypass, suspendedForPrivateDns = false, otherVpn = false, desired = true)
        if (next == state && !force) return false
        state = next
        FilterNotifications.updateStatus(this, next)
        if (next == FilterState.BYPASSED) FilterNotifications.showBypassed(this) else FilterNotifications.clearAlert(this)
        if (report) scope.launch { runCatching { report(next) } }
        return true
    }

    /**
     * DNS privé strict : le tunnel est arrêté (sinon plus aucune résolution), le
     * filtrage reste VOULU et repartira quand le réglage sera retiré. L'enfant est
     * prévenu, le parent voit « suspendu ».
     */
    private fun suspendForPrivateDns() {
        runCatching { cache.suspendedPrivateDns = true }
        state = FilterState.SUSPENDED_PRIVATE_DNS
        val client = filterClient
        val blocked = !FilterNotifications.canAlert(this)
        // Hors du scope du service (annulé à l'arrêt) : l'état doit remonter.
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { client.reportStatus(FilterState.SUSPENDED_PRIVATE_DNS, notificationsBlocked = blocked) }
        }
        if (store.isEnrolled) FilterNotifications.showSuspendedPrivateDns(this)
        stopVpn(reportInactive = false)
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
        val client = filterClient
        val blocked = !FilterNotifications.canAlert(this)
        // Hors du scope du service (annulé juste après) : la coupure doit remonter.
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { client.reportStatus(FilterState.OFF, notificationsBlocked = blocked, revokedNow = true) }
        }
        // Filtrage mis en pause par le parent : « Réactiver » n'aurait pas de sens.
        if (store.isEnrolled && !paused) FilterNotifications.showOff(this, askedByParent = false)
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
        /** Taille maximale d'une réponse DNS relayée (au-delà : réponse tronquée). */
        private const val MAX_DNS = 4096
        /**
         * MTU du tunnel : seul le trafic DNS vers le résolveur virtuel y passe et ne
         * quitte jamais le téléphone ; on la relève pour qu'une réponse de MAX_DNS
         * octets (+ en-têtes IPv6/UDP) tienne dans un seul paquet.
         */
        private const val MTU = MAX_DNS + 104
        /** Par serveur : le résolveur d'Android abandonne une requête au bout d'environ 5 s. */
        private const val UPSTREAM_TIMEOUT_MS = 2_000
        /** Second résolveur du même service (Quad9), essayé si le premier ne répond pas. */
        private const val UPSTREAM_FALLBACK = "149.112.112.112"
        private const val MAX_INFLIGHT = 48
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
        fun start(context: Context): Boolean = runCatching {
            val intent = Intent(context, LocalDnsVpnService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
        }.isSuccess

        fun stop(context: Context) {
            runCatching {
                context.startService(Intent(context, LocalDnsVpnService::class.java).setAction(ACTION_STOP))
            }
        }

        /**
         * Le consentement VPN d'Android existe encore : le tunnel peut repartir sans geste.
         * ATTENTION : VpnService.prepare() n'est pas une simple lecture ; si un autre VPN
         * tourne et que notre appli a déjà le consentement, Android le remplace. À
         * n'appeler que si aucun autre VPN n'est actif (WatchdogPolicy, restartIfDesired).
         */
        fun hasConsent(context: Context): Boolean =
            runCatching { VpnService.prepare(context) }.getOrNull() == null

        /**
         * Relance le filtrage après un redémarrage ou une mise à jour de l'app, s'il
         * est toujours VOULU (il a été activé, et n'a pas été arrêté par un
         * désenrôlement — une coupure par l'enfant ou par un autre VPN ne retire pas
         * cette volonté). En device owner, le VPN permanent du système a déjà relancé
         * le tunnel ; cet appel sert le mode Standard.
         *
         * Android ne permet de démarrer un VPN sans geste de l'utilisateur QUE si son
         * consentement existe encore (prepare == null). Sinon on ne peut rien forcer :
         * l'enfant reçoit la notification « Réactiver » (sauf si le parent a mis le
         * filtrage en pause), et le parent voit « coupé ».
         * Tout est best-effort : ne doit jamais faire planter l'appelant.
         */
        fun restartIfDesired(context: Context) {
            val store = SupervisionStore(context)
            if (!store.isEnrolled || !store.filterDesired) return
            // Un autre VPN tourne déjà : prepare() le remplacerait sans geste de l'enfant.
            // On ne touche à rien ; la veille signale « autre VPN ».
            if (PrivateDnsProbe.otherVpnActive(context)) return
            if (!hasConsent(context)) {
                val paused = runCatching {
                    FilterClient(store).fromCache(FilterCache(context))?.policy?.enabled == false
                }.getOrDefault(false)
                if (!paused) runCatching { FilterNotifications.showOff(context, askedByParent = false) }
                return
            }
            start(context)
        }
    }
}
