package fr.controleparental.child.filter

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import android.util.Log
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.data.Http
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.ui.FilterActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.FileDescriptor
import java.io.FileOutputStream
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.time.Instant
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.Semaphore
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * LOT 4 / 13b / 23 — VpnService LOCAL : résolveur DNS filtrant (C1/C2/C3/C4/C7).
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
 * qui dit l'état réel : actif, en pause, contourné, suspendu). Une coupure (onRevoke)
 * est signalée au parent ET à l'enfant, avec un bouton « Réactiver ».
 *
 * DNS privé « strict » (Android 9+) : le système exige alors du DNS sur TLS vers
 * le fournisseur choisi, que notre résolveur ne sert pas ; garder le tunnel
 * rendrait toute résolution impossible (plus d'Internet). Le filtrage est donc
 * SUSPENDU, visiblement, et repart quand le réglage revient sur « Automatique »
 * ou « Désactivé » (FilterWatchdog). Exception : avec « Bloquer les connexions
 * sans VPN », arrêter le tunnel couperait tout ; on le garde et on alerte.
 *
 * LOT 23 — FIABILITÉ (incident du 10/12/2026 : tunnel établi, plus aucune résolution
 * DNS, pour tout le téléphone, jusqu'au redémarrage) :
 *   * notre propre appli est HORS du tunnel (addDisallowedApplication) : la synchro,
 *     les rapports au parent et le SOS ne dépendent jamais de la santé du filtre. Ce
 *     n'est pas un contournement : ce trafic va à NOTRE serveur de supervision ;
 *   * la boucle de lecture ne meurt plus sur une erreur (journalisée, puis reprise),
 *     ne tourne jamais à vide, et « bat » au moins chaque seconde ;
 *   * une VEILLE DE VIVACITÉ ([TunnelHealthPolicy], toutes les 15 s) reconstruit le
 *     tunnel si la boucle est morte ou figée, ou si l'amont ne répond plus alors
 *     qu'Internet marche ; si l'échec persiste, le filtrage est SUSPENDU VISIBLEMENT
 *     (enfant prévenu, parent informé) au lieu de couper Internet, et repart seul ;
 *   * amont en course échelonnée ([UpstreamRace]), dernier bon serveur en tête,
 *     réponses autorisées gardées ([DnsAnswerCache]), DNS du réseau suivis en direct
 *     (NetworkCallback) ;
 *   * fils d'exécution DÉDIÉS (lecture, requêtes, amont, veille) : plus rien ne
 *     dépend de Dispatchers.IO, partagé avec le reste de l'appli.
 *
 * Seules les adresses du résolveur virtuel (IPv4 et IPv6) sont routées dans le
 * tunnel : tout le reste du trafic est inchangé (le 112 n'est jamais concerné).
 * Limites documentées dans docs/09 §7.3.
 */
class LocalDnsVpnService : VpnService() {

    /** Synchro avec le serveur seulement : jamais sur le chemin d'une requête DNS. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val clock: () -> Long = SystemClock::elapsedRealtime
    /** Surveillance de vivacité seulement : ne compte pas la veille du téléphone. */
    private val awake: () -> Long = AwakeClock::now

    // --- Fils d'exécution DÉDIÉS (LOT 23) ------------------------------------
    /** Requêtes DNS en cours : au plus MAX_INFLIGHT (sémaphore), fils créés à la demande. */
    private val workers: ExecutorService = pool("dns-requete", MAX_INFLIGHT, LinkedBlockingQueue())
    /** Échanges avec l'amont (course échelonnée) : borné ; au-delà, l'essai compte comme un échec. */
    private val racers: ExecutorService = pool("dns-amont", MAX_UPSTREAM_THREADS, LinkedBlockingQueue(MAX_UPSTREAM_THREADS))
    private var monitor: ScheduledExecutorService = newMonitor()
    private var monitorTask: ScheduledFuture<*>? = null

    private val engine = DnsFilterEngine(FilterConfig.EMPTY)
    private val upstreamHealth = UpstreamHealth(awake)
    private val upstreamOrder = UpstreamOrder(clock)
    private val answerCache = DnsAnswerCache(clock)
    private val race = UpstreamRace({ query, server -> exchangeOne(query, server) }, racers)
    // Réponses jusqu'à MAX_DNS octets renvoyées entières (MTU du tunnel relevé en
    // conséquence) : pas de « réponse tronquée » qui forcerait un repli TCP non servi.
    private val core = DnsResolverCore(
        engine, { query -> exchangeUpstream(query) }, maxPayload = MAX_DNS, answers = answerCache,
        trace = { Log.w(TAG, it) },
    )
    private val networks = UnderlyingNetworks()
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private val hooks = FilterTestHooks.current
    private val probeId = AtomicInteger((System.nanoTime() and 0xFFFF).toInt())
    private val primaryUpstream: InetAddress? by lazy { runCatching { InetAddress.getByName(Config.dnsUpstream) }.getOrNull() }
    private val secondaryUpstream: InetAddress? by lazy { runCatching { InetAddress.getByName(UPSTREAM_FALLBACK) }.getOrNull() }

    private var reportingDevice: String? = null
    @Volatile private var unstableLoop = false
    private var recovery = "unknown"
    private lateinit var store: SupervisionStore
    private lateinit var filterClient: FilterClient
    private lateinit var cache: FilterCache

    private val tunnelLock = Any()
    @Volatile private var tunnel: Tunnel? = null
    private var generation = 0
    private var syncJob: Job? = null

    private val writeLock = Any()
    private val pending = ArrayDeque<FilterClient.DomainEvent>()
    /** Requêtes DNS traitées en même temps (chacune peut attendre l'amont) : au-delà, SERVFAIL. */
    private val inflight = Semaphore(MAX_INFLIGHT)
    @Volatile private var logAllowed = false
    @Volatile private var askToBrowse = false
    @Volatile private var paused = false
    @Volatile private var state = FilterState.ACTIVE
    /** Serveurs DNS du réseau d'origine relus toutes les 30 s : filet si le NetworkCallback n'a rien dit. */
    @Volatile private var underlyingDnsPolled: List<InetAddress> = emptyList()

    // --- Veille de vivacité (fil « dns-veille » seulement) -------------------
    @Volatile private var upstreamRebuildAt: Long? = null
    private val loopRebuilds = ArrayDeque<Long>()
    @Volatile private var retryAttempt = 0
    /** Sur [clock] : après une longue veille, on réessaie dès le réveil. */
    @Volatile private var nextRetryAt = 0L
    /** Fin du dernier passage de la veille (temps éveillé). */
    @Volatile private var monitorRestSince = 0L

    /** Un tunnel établi et son fil de lecture. */
    private inner class Tunnel(val pfd: ParcelFileDescriptor, val generation: Int) {
        @Volatile var closing = false
        val output = FileOutputStream(pfd.fileDescriptor)
        /** Fil de lecture EN SERVICE (LOT 23b : remplaçable sans toucher au tunnel). */
        @Volatile var reader = Reader(this, 1)
            private set
        val liveness: Liveness get() = reader.liveness

        fun start() = reader.start()

        /**
         * LOT 23b — Boucle FIGÉE : un nouveau fil de lecture sur le MÊME descripteur. Le
         * tunnel, l'interface et le réseau VPN d'Android ne bougent pas : aucune coupure
         * DNS pour les applis (rétablir tout le VPN faisait basculer l'interface, et des
         * résolutions échouaient pendant la bascule — S28.5 sur Android 15). L'ancien fil,
         * s'il se réveille, voit qu'il est arrêté et sort ; au pire il sert un dernier paquet.
         */
        fun restartReader(): Reader {
            val old = reader
            old.stopped = true
            val r = Reader(this, old.index + 1)
            reader = r
            r.start()
            return r
        }

        /**
         * Ferme le tunnel. [wait] : laisser d'abord le fil de lecture sortir (au plus
         * 1,5 s) pour qu'il ne lise jamais un descripteur déjà réattribué.
         */
        fun close(wait: Boolean) {
            closing = true
            val r = reader
            r.stopped = true
            if (wait && Thread.currentThread() !== r.thread) runCatching { r.thread.join(1_500) }
            runCatching { pfd.close() }
        }
    }

    /** Un fil de lecture d'un tunnel, avec sa propre vivacité. */
    private inner class Reader(val tunnel: Tunnel, val index: Int) {
        @Volatile var stopped = false
        val liveness = Liveness()
        val thread = Thread({ readLoop(tunnel, this) }, "dns-tunnel-${tunnel.generation}-$index").apply { isDaemon = true }
        fun start() = thread.start()
    }

    override fun onCreate() {
        super.onCreate()
        store = SupervisionStore(this)
        reportingDevice = store.load()?.deviceId
        filterClient = FilterClient(store)
        cache = FilterCache(this)
        // Démarrage avec la dernière config connue (hors ligne OK).
        filterClient.fromCache(cache)?.let { apply(it) }
    }

    // Même processus que la supervision. Le retour réseau ne démarre jamais un
    // VPN arrêté et ne touche ni au tunnel ni à la boucle de résolution.
    private val reconnectClient by lazy {
        val http = Http.syncClient.newBuilder().callTimeout(2, TimeUnit.SECONDS).build()
        FilterClient(store, SupabaseClient(store, http))
    }
    // Une liaison mobile lente garde le délai habituel dès le deuxième essai.
    private val retryClient by lazy { FilterClient(store, SupabaseClient(store, Http.syncClient)) }
    private val refresh: suspend (Boolean) -> Boolean = { retry ->
        val client = if (retry) retryClient else reconnectClient
        client.syncAndCache(cache, ::apply) != null
    }

    private fun apply(config: FilterConfig) {
        engine.update(config)
        logAllowed = config.policy.logAllowed
        askToBrowse = config.policy.askToBrowse
        val nowPaused = !config.policy.enabled
        if (nowPaused != paused) {
            paused = nowPaused
            // Pause / reprise décidée par le parent : la notification et le parent le savent.
            if (phase == Phase.RUNNING) refreshState(report = true)
        }
    }

    @Synchronized override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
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
        val manual = intent?.getBooleanExtra("manual", false) == true
        if (!startForegroundSafely()) {
            if (isActive) return START_STICKY
            if (manual || (reportingDevice?.let { FilterWatchdog.attempts.countFor(it) } ?: 0) >= WatchdogPolicy.MAX_SILENT_ATTEMPTS) {
                runCatching {
                    cache.revoked = true
                    FilterNotifications.showOff(this, askedByParent = false)
                }
            }
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_HEAL && phase != Phase.STOPPED) {
            heal()
            return START_STICKY
        }
        if (phase == Phase.SUSPENDED_UPSTREAM) {
            // Relance par Android (VPN permanent, redémarrage du service) pendant une
            // suspension : c'est l'essai périodique qui décide de la reprise (pas de
            // rafale d'essais si Android relance le service en boucle).
            return START_STICKY
        }
        if (tunnel == null) {
            // START_STICKY et le VPN permanent peuvent arriver avant la veille, ou
            // après une révocation. Recontrôler au dernier moment, même pour notre ordre.
            if (!manual && !runCatching { allowRestart(intent) }.getOrDefault(false)) {
                stopSelf(startId)
                return START_NOT_STICKY
            }
            // DNS privé strict déjà réglé : établir le tunnel couperait Internet.
            val bypass = runCatching { PrivateDnsProbe.detect(this) }.getOrNull()
            if (PrivateDnsPolicy.shouldSuspend(bypass, lockdown())) {
                suspendForPrivateDns()
                return START_NOT_STICKY
            }
            recovery = if (manual) "manual" else "automatic"
            establish()
        }
        return START_STICKY
    }

    private fun allowRestart(intent: Intent?): Boolean {
        val device = reportingDevice ?: return false
        val requested = intent?.getStringExtra("restartDevice")
        if (!Config.featureNetworkFilter || (requested != null && requested != device)) return false
        val attempts = FilterWatchdog.attempts
        val decision = WatchdogPolicy.restart(
            SupervisionStore.current.value?.deviceId == device && store.isEnrolled,
            SupervisionService.supervisionVisible(this, fresh = true), store.filterDesired,
            isActive, cache.revoked, paused, PrivateDnsProbe.detect(this), PrivateDnsProbe.otherVpnActive(this),
            // La veille a déjà réservé son essai avant startForegroundService.
            if (requested == null) attempts.countFor(device) else 0,
        )
        if (decision != WatchdogPolicy.Resume.TRY_SILENT) return false
        if (requested == null && !attempts.reserve(device, clock())) return false
        FilterWatchdog.recordRestart(this, device, cache)
        // Préparation d'un vrai démarrage uniquement. Ne jamais ouvrir l'écran
        // d'accord à la place de l'enfant, ni prendre la place d'un autre VPN.
        return when (WatchdogPolicy.consent(cache.revoked, PrivateDnsProbe.otherVpnActive(this, ifUnknown = true)) {
            prepare(this) == null
        }) {
            WatchdogPolicy.Resume.TRY_SILENT -> true
            WatchdogPolicy.Resume.ASK_CHILD -> {
                cache.revoked = true
                FilterNotifications.showOff(this, askedByParent = false)
                false
            }
            else -> false
        }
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
            // LOT 23 : lecture non bloquante, attendue par poll() avec un délai : la boucle
            // « bat » chaque seconde (vivacité) et sort proprement à la fermeture.
            .setBlocking(false)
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
        // LOT 23 : NOTRE appli hors du tunnel. Sa synchro, ses rapports au parent et le SOS
        // ne dépendent plus jamais du filtre (ni d'un amont en panne, ni de sa boucle).
        // Ce n'est pas un contournement : ce trafic va à notre serveur de supervision.
        // Refus (improbable) : on continue sans, comme avant.
        runCatching { b.addDisallowedApplication(packageName) }
            .onFailure { Log.w(TAG, "appli non exclue du tunnel (${it.javaClass.simpleName})") }
        // Sinon Android considère la connexion comme « limitée » dès que le VPN tourne
        // (mises à jour et sauvegardes suspendues).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) b.setMetered(false)
        // Bouton « réglages » de la fiche VPN d'Android → notre écran de filtrage.
        b.setConfigureIntent(
            PendingIntent.getActivity(this, 0, FilterActivity.intent(this, null), PendingIntent.FLAG_IMMUTABLE),
        )
        return b.establish()
    }

    /**
     * Repli IPv4 seul si l'appareil refuse la configuration IPv6. establish() renvoie
     * null (sans exception) quand le consentement manque : les deux essais échouent
     * alors de la même façon.
     */
    private fun openTunnel(): ParcelFileDescriptor? =
        runCatching { buildTunnel(withIpv6 = true) }.getOrNull()
            ?: runCatching { buildTunnel(withIpv6 = false) }.getOrNull()

    private fun establish() {
        val pfd = openTunnel()
        if (pfd == null) {
            if (store.filterDesired && !paused) FilterNotifications.showOff(this, askedByParent = false)
            stopVpn(reportInactive = false)
            return
        }
        // Désenrôlé pendant l'établissement du tunnel (course avec le démontage) :
        // ne JAMAIS reposer filterDesired ni le VPN always-on.
        val deviceId = SupervisionStore.current.value?.deviceId
        if (!store.isEnrolled || deviceId == null || deviceId != reportingDevice) {
            runCatching { pfd.close() }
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
        registerNetworkCallback()
        startTunnel(pfd, freshEpisode = true)
        FilterWatchdog.onTunnelRunning()
        refreshState(report = true, force = true)
        startMonitor()
        activeRefresh.set(refresh)
        if (syncJob?.isActive != true) syncJob = scope.launch { syncLoop() }
    }

    /**
     * Met [pfd] en service : nouveau fil de lecture, puis fermeture de l'ancien tunnel
     * (Android a déjà remplacé son interface : aucune coupure entre les deux).
     * [freshEpisode] : premier établissement ou reprise après suspension (la santé de
     * l'amont repart de zéro) ; faux pour une reconstruction par la veille.
     */
    private fun startTunnel(pfd: ParcelFileDescriptor, freshEpisode: Boolean) {
        val old: Tunnel?
        synchronized(tunnelLock) {
            val t = Tunnel(pfd, ++generation)
            old = tunnel
            tunnel = t
            liveness = t.liveness
            if (freshEpisode) {
                upstreamHealth.restart()
                upstreamRebuildAt = null
                loopRebuilds.clear()
            }
            phase = Phase.RUNNING
            t.start()
            Log.i(TAG, "tunnel ${t.generation} en service${if (old != null) " (remplace le tunnel ${old.generation})" else ""}")
        }
        old?.close(wait = true)
    }

    // --- Boucle de lecture du tunnel (fil dédié) -----------------------------
    private fun readLoop(t: Tunnel, r: Reader) {
        val live = r.liveness
        val fd = t.pfd.fileDescriptor
        val buffer = ByteArray(MTU)
        val poll = arrayOf(StructPollfd().apply { this.fd = fd; events = OsConstants.POLLIN.toShort() })
        var errors = 0
        try {
            while (!t.closing && !r.stopped) {
                live.beat()
                val n = try {
                    hooks.beforeRead(t.generation)
                    readOnce(fd, poll, buffer)
                } catch (e: Exception) {
                    if (t.closing || r.stopped) break
                    -errorCode(e)
                }
                if (n == NOTHING) continue
                if (n <= 0) {
                    // Erreur, ou lecture vide après « prêt » : JAMAIS de sortie silencieuse ni
                    // de boucle à vide. Journalisée, courte pause, puis on relit ; une longue
                    // série fait sortir la boucle, et la veille reconstruit le tunnel.
                    errors++
                    Log.w(TAG, "tunnel ${t.generation} : lecture en échec (${if (n == 0) "vide" else "errno ${-n}"}), $errors d'affilée")
                    if (ReadLoopPolicy.onError(errors) == ReadLoopPolicy.Next.GIVE_UP) {
                        Log.e(TAG, "tunnel ${t.generation} : $errors échecs de lecture d'affilée, la boucle s'arrête (la veille reconstruit le tunnel)")
                        break
                    }
                    SystemClock.sleep(ReadLoopPolicy.backoffMs(errors))
                    continue
                }
                if (errors > 0) Log.i(TAG, "tunnel ${t.generation} : lecture rétablie après $errors échec(s)")
                errors = 0
                live.lastPacketAt = awake()
                onPacket(buffer.copyOf(n))           // copie avant réécriture du buffer
            }
        } catch (e: Throwable) {
            Log.e(TAG, "tunnel ${t.generation} : boucle de lecture interrompue", e)
        } finally {
            live.alive = false
            Log.i(TAG, "tunnel ${t.generation} : boucle de lecture ${r.index} terminée (arrêt voulu : ${t.closing || r.stopped})")
        }
    }

    /** Octets lus ; [NOTHING] si rien à lire dans le délai ; lève une exception sur erreur. */
    private fun readOnce(fd: FileDescriptor, poll: Array<StructPollfd>, buffer: ByteArray): Int {
        poll[0].revents = 0
        if (Os.poll(poll, POLL_MS) == 0) return NOTHING
        val rev = poll[0].revents.toInt()
        if (rev and (OsConstants.POLLERR or OsConstants.POLLHUP or OsConstants.POLLNVAL) != 0) {
            throw IOException("état du tunnel : $rev")
        }
        if (rev and OsConstants.POLLIN == 0) return NOTHING
        return try {
            Os.read(fd, buffer, 0, buffer.size)
        } catch (e: ErrnoException) {
            if (e.errno == OsConstants.EAGAIN || e.errno == OsConstants.EINTR) NOTHING else throw e
        }
    }

    private fun errorCode(e: Exception): Int = ((e as? ErrnoException)?.errno ?: (e.cause as? ErrnoException)?.errno ?: OsConstants.EIO).coerceAtLeast(1)

    private fun onPacket(packet: ByteArray) {
        // DNS sur TCP (53) ou DoT opportuniste (853) vers notre résolveur : non
        // servis. Un RST immédiat fait revenir le système à l'UDP sans attendre.
        val syn = IpTcp.parseSyn(packet, packet.size)
        if (syn != null) {
            if (syn.dstPort == 53 || syn.dstPort == 853) writePacket(IpTcp.buildRst(syn))
            return
        }
        if (!inflight.tryAcquire()) {
            rejectBusy(packet)
            return
        }
        try {
            workers.execute {
                try {
                    handlePacket(packet)
                } catch (e: Throwable) {
                    Log.w(TAG, "requête DNS non traitée (${e.javaClass.simpleName})")
                } finally {
                    inflight.release()
                }
            }
        } catch (_: RejectedExecutionException) {
            inflight.release()
            rejectBusy(packet)
        }
    }

    /** Trop de requêtes en attente de l'amont : SERVFAIL immédiat (le client réessaiera). */
    private fun rejectBusy(packet: ByteArray) {
        val dg = IpUdp.parse(packet, packet.size) ?: return
        if (dg.dstPort != 53) return
        val q = DnsPacket.parseQuestion(dg.payload) ?: return
        // Diagnostic technique (aucun nom) : seul refus rapide du filtre qui n'était pas journalisé.
        Log.w(TAG, "requête refusée (SERVFAIL) : $MAX_INFLIGHT requêtes déjà en cours (type ${q.qtype})")
        writeResponse(dg, DnsPacket.buildServFail(dg.payload, q))
    }

    private fun handlePacket(packet: ByteArray) {
        val dg = IpUdp.parse(packet, packet.size) ?: return   // ni UDP/IPv4 ni UDP/IPv6 : non servi
        if (dg.dstPort != 53) return                          // uniquement DNS
        val outcome = core.handle(dg.payload)
        outcome.response?.let { writeResponse(dg, it) }
        outcome.event?.let { event ->
            event.block?.rule?.let { hooks.onRuleBlocked(it) }
            record(event)
        }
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

    // --- Amont ---------------------------------------------------------------
    /**
     * Échange avec les résolveurs amont (sockets PROTÉGÉS : ils sortent du tunnel, pas
     * de boucle), en course échelonnée : le dernier serveur qui a répondu, Quad9, son
     * second serveur, puis les serveurs DNS du réseau d'origine (portail captif, réseau
     * qui bloque les DNS publics). La décision de filtrage est prise AVANT : le repli ne
     * laisse rien passer de plus. Chaque issue nourrit la veille de vivacité.
     */
    private fun exchangeUpstream(query: ByteArray): ByteArray? {
        val servers = upstreamServers()
        val outcomes = ArrayList<String>(servers.size)
        val win = race.exchange(
            query, servers, valid = { DnsResolverCore.matches(query, it) },
            report = { server, what -> synchronized(outcomes) { outcomes.add("${server.hostAddress} : $what") } },
        )
        // Diagnostic technique (aucun nom demandé) : seulement quand l'amont n'a pas tranché.
        if (win == null || !win.conclusive) {
            val qtype = DnsPacket.parseQuestion(query)?.qtype
            Log.w(TAG, "amont ${if (win == null) "sans réponse" else "non concluant"} (type $qtype, ${servers.size} serveur(s)) : ${synchronized(outcomes) { outcomes.joinToString(" ; ") }}")
        }
        if (win == null) {
            upstreamHealth.onFailure()
            return null
        }
        upstreamHealth.onAnswer()
        if (win.conclusive) upstreamOrder.onAnswered(win.server)
        return win.response
    }

    private fun upstreamServers(): List<InetAddress> {
        hooks.upstreamOverride()?.let { return it }
        val network = networks.dnsServers.ifEmpty { underlyingDnsPolled }
        return upstreamOrder.order(UpstreamOrder.candidates(primaryUpstream, secondaryUpstream, network, ::isOwnResolver))
    }

    private fun isOwnResolver(a: InetAddress): Boolean =
        a.hostAddress == VPN_DNS || a == runCatching { InetAddress.getByName(VPN_DNS6) }.getOrNull()

    /** Un serveur : UDP, puis TCP vers le même serveur si la réponse est TRONQUÉE (TC=1). */
    private fun exchangeOne(query: ByteArray, server: InetAddress): ByteArray? {
        val udp = exchangeUdp(query, server) ?: return null
        if (DnsPacket.isTruncated(udp)) forwardTcp(query, server)?.let { return it }
        return udp
    }

    private fun exchangeUdp(query: ByteArray, server: InetAddress): ByteArray? = runCatching {
        DatagramSocket().use { sock ->
            protect(sock)
            sock.soTimeout = UpstreamRace.PER_SERVER_TIMEOUT_MS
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
            sock.soTimeout = UpstreamRace.PER_SERVER_TIMEOUT_MS
            sock.connect(InetSocketAddress(server, 53), UpstreamRace.PER_SERVER_TIMEOUT_MS)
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

    /**
     * Sonde technique de l'amont : « NS de la racine » — aucun nom de site, rien de
     * l'enfant. Vrai si un serveur a répondu.
     */
    private fun probeUpstream(): Boolean {
        val q = DnsPacket.buildQuery(probeId.incrementAndGet(), "", DnsPacket.TYPE_NS) ?: return false
        return exchangeUpstream(q) != null
    }

    private fun writeResponse(dg: IpUdp.Datagram, dnsPayload: ByteArray) {
        // Réponse : du résolveur virtuel (dst d'origine) vers le client (src d'origine).
        writePacket(IpUdp.build(dg.dstIp, 53, dg.srcIp, dg.srcPort, dnsPayload))
    }

    /** Écrit dans le tunnel EN SERVICE (une réponse survit à une reconstruction). */
    private fun writePacket(pkt: ByteArray) {
        val out = tunnel?.output ?: return
        try {
            synchronized(writeLock) { out.write(pkt) }
        } catch (_: IOException) {
            // Tunnel plein ou en cours de remplacement : le client réessaiera.
        }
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

    // --- Veille de vivacité (LOT 23) -----------------------------------------
    private fun newMonitor(): ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor(threads("dns-veille"))

    private fun startMonitor() {
        synchronized(tunnelLock) {
            if (monitorTask?.isDone == false) return
            lastMonitorTickAt = awake()
            monitorRestSince = lastMonitorTickAt
            monitorTask = runCatching {
                monitor.scheduleWithFixedDelay(
                    Runnable { healthTickSafe() }, TunnelHealthPolicy.CHECK_EVERY_MS, TunnelHealthPolicy.CHECK_EVERY_MS, TimeUnit.MILLISECONDS,
                )
            }.getOrNull()
        }
    }

    private fun healthTickSafe() {
        try {
            healthTick()
        } catch (e: Throwable) {
            Log.e(TAG, "veille du tunnel : passage en échec", e)
        } finally {
            monitorRestSince = awake()
        }
    }

    private fun healthTick() {
        val now = awake()
        lastMonitorTickAt = now
        when (phase) {
            Phase.STOPPED -> return
            Phase.SUSPENDED_UPSTREAM -> {
                clock().let { if (it >= nextRetryAt) retryFromSuspension(it) }
                return
            }
            Phase.RUNNING -> Unit
        }
        val t = tunnel ?: return
        // L'amont a répondu depuis la dernière reconstruction : l'épisode est clos.
        upstreamRebuildAt?.let { if (upstreamHealth.lastOkAt > it) upstreamRebuildAt = null }
        while (loopRebuilds.isNotEmpty() && now - loopRebuilds.first() >= TunnelHealthPolicy.LOOP_REBUILD_WINDOW_MS) loopRebuilds.removeFirst()
        val facts = TunnelHealthPolicy.Facts(
            nowMs = now,
            loopAlive = t.liveness.alive,
            loopSilentMs = t.liveness.silentMs(),
            monitorRestMs = now - monitorRestSince,
            upstreamOkMs = upstreamHealth.lastOkAt,
            upstreamFailures = upstreamHealth.failuresSinceOk,
            underlyingValidated = underlyingValidated(),
            lockdown = lockdown(),
            upstreamRebuildAtMs = upstreamRebuildAt,
            recentLoopRebuilds = loopRebuilds.size,
        )
        val action = TunnelHealthPolicy.decide(facts)
        val summary = describe(t, facts)
        if (action == TunnelHealthPolicy.Action.OK) Log.d(TAG, "veille : OK — $summary") else Log.i(TAG, "veille : $action — $summary")
        when (action) {
            TunnelHealthPolicy.Action.OK -> Unit
            TunnelHealthPolicy.Action.PROBE -> {
                val ok = probeUpstream()
                Log.i(TAG, "veille : sonde de l'amont → ${if (ok) "répond" else "muet"}")
            }
            TunnelHealthPolicy.Action.REBUILD_LOOP -> {
                loopRebuilds.addLast(now)
                when (TunnelHealthPolicy.loopRepair(t.liveness.alive)) {
                    TunnelHealthPolicy.LoopRepair.RESTART_READER -> {
                        val r = synchronized(tunnelLock) { if (tunnel === t) t.restartReader() else null }
                        if (r != null) {
                            liveness = r.liveness
                            Log.w(TAG, "relance de la boucle de lecture (figée) sur le même tunnel ${t.generation} : fil ${r.index}, réseau inchangé")
                        }
                    }
                    TunnelHealthPolicy.LoopRepair.REESTABLISH -> rebuild("boucle de lecture arrêtée")
                }
            }
            TunnelHealthPolicy.Action.REBUILD_UPSTREAM -> {
                upstreamRebuildAt = now
                rebuild("amont muet alors qu'Internet marche")
            }
            TunnelHealthPolicy.Action.SUSPEND -> suspendForUpstream(
                loop = !TunnelHealthPolicy.loopHealthy(facts),
            )
        }
    }

    private fun describe(t: Tunnel, f: TunnelHealthPolicy.Facts): String =
        "tunnel ${t.generation}, boucle ${if (f.loopAlive) "vivante" else "MORTE"} (battement il y a ${f.loopSilentMs} ms, " +
            "dernier paquet il y a ${if (t.liveness.lastPacketAt == 0L) "—" else "${f.nowMs - t.liveness.lastPacketAt} ms"}), " +
            "amont : dernière réponse il y a ${f.nowMs - f.upstreamOkMs} ms, ${f.upstreamFailures} échec(s) depuis, " +
            "Internet validé : ${f.underlyingValidated}, reconstructions récentes : ${f.recentLoopRebuilds}, " +
            "veille précédente il y a ${f.monitorRestMs} ms"

    /** Reconstruit le tunnel (fermer + rétablir ; le consentement existe). */
    private fun rebuild(reason: String) {
        Log.w(TAG, "reconstruction du tunnel : $reason")
        val pfd = openTunnel()
        if (pfd == null) {
            Log.w(TAG, "reconstruction impossible (consentement VPN retiré ?) : filtrage signalé coupé")
            onTunnelLost()
            return
        }
        startTunnel(pfd, freshEpisode = false)
    }

    /** Relance demandée par FilterWatchdog : la veille ne passait plus. */
    private fun heal() {
        Log.w(TAG, "veille du tunnel relancée (dernier passage il y a ${awake() - lastMonitorTickAt} ms)")
        synchronized(tunnelLock) {
            monitorTask?.cancel(true)
            monitorTask = null
            runCatching { monitor.shutdownNow() }
            monitor = newMonitor()
        }
        startMonitor()
        runCatching { monitor.execute { healthTickSafe() } }
    }

    /**
     * L'amont ne répond plus (ou le tunnel ne tient pas) alors qu'Internet marche :
     * garder le tunnel serait un trou noir DNS pour tout le téléphone. Le filtrage est
     * SUSPENDU, VISIBLEMENT : l'enfant est prévenu (notification), le parent voit
     * « suspendu » (filter_status.vpn_active = false, bypass_reason =
     * « upstream_unreachable »). Le service reste là et réessaie de lui-même.
     */
    private fun suspendForUpstream(loop: Boolean) {
        unstableLoop = loop
        val reason = FilterReason.of(FilterState.SUSPENDED_UPSTREAM, loop)
        Log.w(TAG, "filtrage SUSPENDU : $reason (réessai dans ${SuspensionRetry.delayMs(0) / 1000} s)")
        val old: Tunnel?
        synchronized(tunnelLock) {
            old = tunnel
            tunnel = null
            liveness = null
            phase = Phase.SUSPENDED_UPSTREAM
            retryAttempt = 0
            nextRetryAt = clock() + SuspensionRetry.delayMs(0)
        }
        old?.close(wait = true)
        answerCache.clear()
        upstreamOrder.forget()
        state = FilterState.SUSPENDED_UPSTREAM
        FilterNotifications.updateStatus(this, state)
        if (store.isEnrolled) FilterNotifications.showSuspendedUpstream(this, loop)
        report(state)
    }

    private fun retryFromSuspension(now: Long) {
        retryAttempt++
        nextRetryAt = now + SuspensionRetry.delayMs(retryAttempt)
        if (!underlyingValidated()) {
            Log.i(TAG, "suspendu : essai n°$retryAttempt — pas d'Internet validé, on attend")
            return
        }
        val ok = probeUpstream()
        Log.i(TAG, "suspendu : essai n°$retryAttempt de l'amont → ${if (ok) "répond, le filtrage repart" else "muet"}")
        if (ok) resumeFromSuspension()
    }

    private fun resumeFromSuspension() {
        if (!store.isEnrolled) return
        val bypass = runCatching { PrivateDnsProbe.detect(this) }.getOrNull()
        if (PrivateDnsPolicy.shouldSuspend(bypass, lockdown())) {
            suspendForPrivateDns()
            return
        }
        val pfd = openTunnel()
        if (pfd == null) {
            onTunnelLost()
            return
        }
        startTunnel(pfd, freshEpisode = true)
        FilterNotifications.clearAlert(this)
        recovery = "automatic"
        refreshState(report = true, force = true)
    }

    /** Un essai de reprise tout de suite (changement de réseau, relance par Android). */
    private fun scheduleRetrySoon() {
        nextRetryAt = clock() + 3_000L
        runCatching { monitor.schedule(Runnable { healthTickSafe() }, 3_500L, TimeUnit.MILLISECONDS) }
    }

    // --- Réseaux d'origine (LOT 23) ------------------------------------------
    private fun registerNetworkCallback() {
        if (networkCallback != null) return
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return
                onNetworkChange(networks.onCapabilities(network.networkHandle, caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)), "réseau")
            }

            override fun onLinkPropertiesChanged(network: Network, lp: LinkProperties) {
                onNetworkChange(networks.onLinkProperties(network.networkHandle, lp.dnsServers), "DNS du réseau")
            }

            override fun onLost(network: Network) {
                onNetworkChange(networks.onLost(network.networkHandle), "réseau perdu")
            }
        }
        // Requête par défaut : NOT_VPN — seuls les réseaux d'origine (Wi-Fi, données mobiles).
        val request = NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
        runCatching { cm.registerNetworkCallback(request, cb); networkCallback = cb }
            .onFailure { Log.w(TAG, "suivi des réseaux indisponible (${it.javaClass.simpleName}) : relevé toutes les 30 s") }
    }

    private fun unregisterNetworkCallback() {
        val cb = networkCallback ?: return
        networkCallback = null
        runCatching { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(cb) }
        networks.clear()
    }

    /** Wi-Fi ↔ données mobiles, nouveaux DNS : oublier le dernier bon serveur et les réponses gardées. */
    private fun onNetworkChange(change: UnderlyingNetworks.Change, why: String) {
        if (!change.reset) return
        Log.i(TAG, "changement de réseau ($why) : ${networks.dnsServers.size} DNS du réseau, dernier bon serveur oublié" +
            if (change.restartsOutage) "" else ", mesure de panne poursuivie")
        upstreamOrder.forget()
        answerCache.clear()
        if (change.restartsOutage) upstreamHealth.restart()
        if (phase == Phase.SUSPENDED_UPSTREAM) scheduleRetrySoon()
    }

    /** Un réseau d'origine a un Internet validé par Android (relevé direct si le suivi n'a rien dit). */
    private fun underlyingValidated(): Boolean =
        if (networkCallback != null && !networks.isEmpty) networks.anyValidated else PrivateDnsProbe.underlyingValidated(this)

    // --- Synchro politique + battement + flush du journal --------------------
    private suspend fun syncLoop() {
        var tick = 0L
        while (scope.isActive) {
            val deviceId = SupervisionStore.current.value?.deviceId
            if (deviceId != null && store.isEnrolled) {
                val changed = if (phase == Phase.RUNNING) refreshState(report = true) else false
                if (phase == Phase.STOPPED) return         // suspendu (DNS privé) ou arrêté pendant ce tour
                if (tick % SYNC_EVERY == 0L) {
                    runCatching { filterClient.syncAndCache(cache, ::apply) }
                    // Battement : y compris pendant une suspension faute d'amont (le parent la voit).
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

    private fun report(s: FilterState, reason: FilterReason = FilterReason.of(s, unstableLoop)) {
        FilterReports.observe(this, reportingDevice, s, reason, recovery)
        if (s == FilterState.ACTIVE) recovery = "unknown"
        else if (s == FilterState.BYPASSED) recovery = "automatic"
    }

    /**
     * Relève le réglage « DNS privé » et l'état du réseau, puis met l'état à jour
     * (actif / en pause / contourné), ou SUSPEND le tunnel si le DNS privé strict le
     * rendrait inutilisable. Un changement est dit TOUT DE SUITE à l'enfant
     * (notification) et, si [report], au parent. Renvoie vrai si l'état a changé.
     */
    private fun refreshState(report: Boolean, force: Boolean = false): Boolean {
        // Suspendu ou arrêté entre-temps (veille, autre fil) : ne jamais réannoncer « actif ».
        if (phase != Phase.RUNNING) return false
        val bypass = runCatching { PrivateDnsProbe.detect(this) }.getOrNull()
        underlyingDnsPolled = runCatching { PrivateDnsProbe.underlyingDnsServers(this) }.getOrDefault(underlyingDnsPolled)
        if (PrivateDnsPolicy.shouldSuspend(bypass, lockdown())) {
            suspendForPrivateDns()
            return true
        }
        engine.setPrivateDnsHost(bypass?.host)
        FilterRuntime.setBypass(bypass)
        val next = FilterState.of(running = true, paused = paused, bypass = bypass, suspendedForPrivateDns = false, otherVpn = false, desired = true)
        if (next == state && !force) return false
        if (phase != Phase.RUNNING) return false
        state = next
        FilterNotifications.updateStatus(this, next)
        if (next == FilterState.BYPASSED) FilterNotifications.showBypassed(this) else FilterNotifications.clearAlert(this)
        if (report) report(next)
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
        report(state)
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
    @Synchronized override fun onRevoke() {
        // Le filtrage reste voulu, mais seul un geste pourra le réactiver.
        onTunnelLost(revoked = true)
        super.onRevoke()
    }

    /** Seul le rappel Android établit le retrait du droit VPN. */
    private fun onTunnelLost(revoked: Boolean = false) {
        if (revoked) runCatching { cache.revoked = true }
        val reason = if (revoked) FilterReason.REVOKED else FilterReason.UNKNOWN
        report(FilterState.OFF, reason)
        if (store.isEnrolled && !paused) FilterNotifications.showOff(this, askedByParent = false, reason = reason)
        stopVpn(reportInactive = false)
    }

    override fun onDestroy() {
        activeRefresh.compareAndSet(refresh, null)
        phase = Phase.STOPPED
        liveness = null
        scope.cancel()
        unregisterNetworkCallback()
        runCatching { monitor.shutdownNow() }
        runCatching { workers.shutdownNow() }
        runCatching { racers.shutdownNow() }
        val t = tunnel
        tunnel = null
        t?.close(wait = false)
        super.onDestroy()
    }

    private fun stopVpn(reportInactive: Boolean) {
        activeRefresh.compareAndSet(refresh, null)
        if (reportInactive) report(FilterState.OFF)
        val t: Tunnel?
        synchronized(tunnelLock) {
            t = tunnel
            tunnel = null
            liveness = null
            phase = Phase.STOPPED
            monitorTask?.cancel(false)
            monitorTask = null
        }
        t?.close(wait = false)
        unregisterNetworkCallback()
        stopSelf()
    }

    private fun startForegroundSafely(): Boolean = runCatching {
        val notif = FilterNotifications.status(this, state)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(FilterNotifications.ID_STATUS, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(FilterNotifications.ID_STATUS, notif)
        }
    }.isSuccess

    /** Vivacité d'un fil de lecture, lisible hors du service (veille, écrans). */
    class Liveness {
        @Volatile var alive = true
        @Volatile private var lastBeat = AwakeClock.now()
        @Volatile var lastPacketAt = 0L

        fun beat() {
            lastBeat = AwakeClock.now()
        }

        /** Temps ÉVEILLÉ depuis le dernier battement : la veille du téléphone n'y compte pas. */
        fun silentMs(): Long = AwakeClock.now() - lastBeat
    }

    /** Où en est le service de filtrage dans ce processus. */
    enum class Phase {
        /** Pas de filtrage (jamais démarré, arrêté, coupé, suspendu pour DNS privé). */
        STOPPED,
        /** Tunnel en service. */
        RUNNING,
        /** LOT 23 : tunnel fermé faute d'amont ; le service réessaie seul et l'a dit. */
        SUSPENDED_UPSTREAM,
    }

    companion object {
        private val activeRefresh = AtomicReference<(suspend (Boolean) -> Boolean)?>(null)
        internal suspend fun refreshOnReconnect(retry: Boolean): Boolean = activeRefresh.get()?.invoke(retry) ?: true

        const val ACTION_STOP = "fr.controleparental.child.filter.STOP"
        /** LOT 23 : la veille du tunnel ne passe plus (FilterWatchdog) : la relancer. */
        const val ACTION_HEAL = "fr.controleparental.child.filter.HEAL"
        private const val TAG = "FiltreDns"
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
        /** Second résolveur du même service (Quad9), essayé si le premier ne répond pas. */
        private const val UPSTREAM_FALLBACK = "149.112.112.112"
        private const val MAX_INFLIGHT = 48
        /** Échanges amont simultanés : une course en lance au plus 4 ; borné bien en deçà de 4 × MAX_INFLIGHT. */
        private const val MAX_UPSTREAM_THREADS = 64
        /** Attente maximale de poll() : la boucle de lecture « bat » au moins à ce rythme. */
        private const val POLL_MS = 1_000
        private const val NOTHING = Int.MIN_VALUE
        private const val FLUSH_EVERY_MS = 30_000L
        private const val SYNC_EVERY = 4L          // ~2 min (4 × 30 s)
        private const val MAX_BUFFER = 500

        @Volatile
        var phase: Phase = Phase.STOPPED
            private set

        @Volatile private var liveness: Liveness? = null

        /** Dernier passage de la veille du tunnel (temps éveillé, [AwakeClock]). */
        @Volatile
        var lastMonitorTickAt: Long = 0L
            private set

        /**
         * État RÉEL du tunnel dans ce processus, lu par « mes données », l'écran de
         * filtrage et la veille : vrai seulement si le tunnel est en service ET que sa
         * boucle de lecture est vivante et bat (LOT 23 — avant : « establish() a réussi »,
         * même boucle morte).
         */
        val isRunning: Boolean
            get() {
                val l = liveness ?: return false
                return phase == Phase.RUNNING && l.alive && l.silentMs() < TunnelHealthPolicy.LOOP_STALE_MS
            }

        /** Le service de filtrage est en vie (tunnel en service, ou suspendu faute d'amont). */
        val isActive: Boolean get() = phase != Phase.STOPPED

        /** LOT 23 : filtrage suspendu faute d'amont ; le service réessaie seul. */
        val suspendedForUpstream: Boolean get() = phase == Phase.SUSPENDED_UPSTREAM

        /** Démarre le service (le consentement VpnService.prepare doit être accordé). */
        fun start(context: Context): Boolean = start(context, restartDevice = null)

        private fun start(context: Context, restartDevice: String?): Boolean = runCatching {
            val automatic = restartDevice != null
            val intent = Intent(context, LocalDnsVpnService::class.java).putExtra("manual", !automatic)
            if (automatic) intent.putExtra("restartDevice", restartDevice)
            checkNotNull(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
                else context.startService(intent))
        }.isSuccess

        fun stop(context: Context) {
            runCatching {
                context.startService(Intent(context, LocalDnsVpnService::class.java).setAction(ACTION_STOP))
            }
        }

        /** LOT 23 : relance la veille du tunnel (service vivant, veille muette). */
        fun heal(context: Context): Boolean = runCatching {
            context.startService(Intent(context, LocalDnsVpnService::class.java).setAction(ACTION_HEAL))
        }.isSuccess

        /** La supervision et sa veille ne réservent qu’un départ à la fois. */
        internal fun restartIfDesired(context: Context, device: String, now: Long): Boolean {
            if (isActive || SupervisionStore.current.value?.deviceId != device) return false
            if (!FilterWatchdog.attempts.reserve(device, now)) return false
            return start(context, restartDevice = device)
        }

        private fun threads(name: String): ThreadFactory {
            val n = AtomicInteger()
            return ThreadFactory { r -> Thread(r, "$name-${n.incrementAndGet()}").apply { isDaemon = true } }
        }

        /** Exécuteur borné à [max] fils, créés à la demande et rendus après 30 s d'inactivité. */
        private fun pool(name: String, max: Int, queue: LinkedBlockingQueue<Runnable>): ExecutorService =
            ThreadPoolExecutor(max, max, 30, TimeUnit.SECONDS, queue, threads(name)).apply { allowCoreThreadTimeOut(true) }
    }
}
