package fr.controleparental.child.enforce

import fr.controleparental.child.attention.AttentionPolicy
import android.app.KeyguardManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.telephony.TelephonyManager
import fr.controleparental.child.data.AppInventoryCollector
import fr.controleparental.child.data.AppMeta
import fr.controleparental.child.data.CollectionWindows
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.data.UsageStatsCollector
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.service.Unenrollment
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import org.json.JSONObject

/**
 * LOT 2 / 13a — Orchestration de l'application des règles côté appareil (couche
 * Android). Toute la logique est déléguée à des objets PURS testés en JVM :
 * [ForegroundTracker] (appli au premier plan + temps du jour), [QuotaUsage] (ce qui
 * compte dans les limites), [SystemExemptions], [CallGuard], [DismissHold],
 * [PolicyEngine], [PauseScreenModel], [RequestLedger], [GraceState], [UsageClock].
 *
 * À chaque passage (~1 s, écran allumé, SANS réseau : le réseau tourne à part) :
 *   1. lecture INCRÉMENTALE des événements d'usage depuis la lecture précédente ;
 *      RECONSTRUCTION complète (rejeu des événements depuis minuit) au démarrage
 *      et à tout changement d'heure ou de fuseau : le temps du jour n'est jamais
 *      remis à zéro sans être recalculé ; à un vrai minuit, simple passage de
 *      jour (l'écran éteint observé en direct est conservé) ;
 *   2. rien n'est recouvert si l'écran est éteint ou verrouillé, pendant un appel
 *      téléphonique, sur un composant d'urgence, ni juste après un appui sur
 *      « Appel d'urgence » ;
 *   3. décision du moteur, puis contenu de l'écran de pause et avertissement.
 *
 * Fils : la boucle évalue sur un fil de calcul sous [lock] ; les boutons de
 * l'écran de pause (fil principal) ne prennent JAMAIS ce verrou (règle n° 3 : le
 * bouton d'urgence n'attend rien). Ils incrémentent [generation] : une décision
 * calculée avant l'appui est jetée par la boucle.
 *
 * Règle n° 3 (112 jamais gêné) : en cas de doute, on ne recouvre pas.
 */
class EnforcementManager(private val context: Context) {

    /**
     * Résultat d'un passage : la décision, l'écran de pause à afficher,
     * l'avertissement dû, et [failedDismiss] quand un appui sur « Appel d'urgence »
     * ou « Accueil » n'a visiblement rien ouvert (l'écran de pause revient avec une
     * consigne).
     */
    data class Evaluation(
        val pkg: String,
        val decision: Decision,
        val screen: PauseScreenModel?,
        val warning: UpcomingWarning?,
        val failedDismiss: DismissHold.Kind? = null,
    )

    private val cache = PolicyCache(context)
    private val store = SupervisionStore(context)
    private val usageAccess = UsageStatsCollector(context)
    private val systemPackages = SystemPackages(context)
    private val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    private val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    private val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val pm = context.packageManager

    /** Verrou de l'état de suivi : pris par la boucle, JAMAIS par le fil principal. */
    private val lock = Any()

    @Volatile private var rules: RuleSet = RuleSet.EMPTY
    @Volatile private var lastSyncAt = 0L          // SystemClock.elapsedRealtime()
    @Volatile private var pauseScreenShown = false
    // Limite commune : ce que cet appareil a compté aujourd'hui, et la somme des autres.
    @Volatile private var ownShare: SharedUsage.Share? = null
    @Volatile private var otherDevices: SharedUsage.Others? = SharedUsage.parse(cache.sharedUsage)
    private var lastShareAt = 0L                   // SystemClock.elapsedRealtime(), cycle réseau seulement

    // --- Sans verrou (boutons de l'écran de pause) ----------------------------
    private val dismissHold = DismissHold()
    private val uiGen = UiGeneration()
    private val inFlight = InFlightRequests()
    private val graceLock = Any()

    // --- Sous [lock] ------------------------------------------------------------
    // Écran partagé et fenêtres : plusieurs applis « reprises » à la fois depuis Android 10.
    private val tracker = ForegroundTracker(
        isHome = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) null else systemPackages::isHome,
        isEmergency = ::isEmergencyScreen,
    )
    private val clockWatch = ClockWatch()
    private var bootstrapped = false
    private var lastQueryEnd = 0L
    private var dayStart = 0L
    private var lastHeartbeatPersist = 0L
    private var lastSignOfLifePersist = 0L
    private val blocked = BlockedIntervals.parse(cache.blockedIntervals)
    private var ledger = RequestLedger.parse(cache.requestLedger)
    private val warned = HashMap<String, UpcomingWarning>()
    private var lastTodayPublish = 0L
    private var lastChoice: String? = null
    private var lastPause = false
    private var wasHome = false

    // Métadonnées d'applis (catégorie, nom, « peut être une nouvelle appli ») et
    // base des applis connues : gardées en mémoire jusqu'à la prochaine synchro
    // des règles (pas de lecture chiffrée à chaque seconde).
    private val categories = HashMap<String, String?>()
    private val labels = HashMap<String, String?>()
    private val newAppCandidates = HashMap<String, Boolean>()
    private var approvedSnapshot: Set<String>? = null
    private var approvedLoaded = false

    @Volatile var young = false
    @Volatile private var apps = emptyList<TodayStatus.App>()

    fun setApps(rows: List<AppInventoryCollector.AppRow>) {
        apps = rows.mapNotNull { row ->
            row.appLabel?.takeIf { it.isNotBlank() }?.let { TodayStatus.App(row.packageName, it, row.category == "game") }
        }.sortedWith(compareByDescending<TodayStatus.App> { it.game }.thenBy { it.label })
    }

    fun setRules(r: RuleSet) {
        rules = r
        onRulesRefreshed()
    }

    fun loadFromCache() {
        cache.rulesJson?.let { json ->
            runCatching { rules = PolicyClient.parseRuleSet(JSONObject(json)) }
        }
        onRulesRefreshed()
    }

    private fun onRulesRefreshed() {
        lastSyncAt = SystemClock.elapsedRealtime()
        synchronized(lock) {
            categories.clear(); labels.clear(); newAppCandidates.clear()
            approvedLoaded = false
            lastTodayPublish = 0L
        }
    }

    /**
     * Faut-il une synchro LÉGÈRE des règles (sans inventaire) avant le cycle
     * normal (~5 min) ? Toutes les 15 s tant que l'écran de pause est affiché
     * (l'enfant attend une réponse : bonus, déblocage), toutes les minutes écran
     * allumé.
     */
    fun syncDue(): Boolean {
        val age = SystemClock.elapsedRealtime() - lastSyncAt
        return when {
            pauseScreenShown -> age >= SYNC_WHILE_PAUSED_MS
            power.isInteractive -> age >= SYNC_WHILE_ACTIVE_MS
            else -> false
        }
    }

    /**
     * Génération des actions de l'enfant : la boucle la lit AVANT d'évaluer et
     * n'affiche rien si elle a changé pendant l'évaluation (appui sur « Appel
     * d'urgence », « Accueil » ou « Encore X minutes »).
     */
    fun generation(): Long = uiGen.snapshot()

    /** La décision évaluée sous la génération [snapshot] est-elle périmée ? */
    fun isStale(snapshot: Long): Boolean = uiGen.isStale(snapshot)

    /** Dernier paquet vu au premier plan (LOT 19) et quand (horloge monotone) ; null : inconnu. */
    @Volatile private var lastForegroundPkg: String? = null
    @Volatile private var lastForegroundAt = 0L
    /** Ce premier plan est-il un écran d'urgence ? Calculé par la boucle (hors du fil principal). */
    @Volatile private var lastForegroundEmergency = false

    /**
     * LOT 19 — Premier plan pour le message des parents et l'écran « Arrêter la
     * sonnerie » : CONNU seulement s'il a été lu il y a moins de
     * AttentionPolicy.FOREGROUND_FRESH_MS (boucle du service, accès aux données
     * d'usage, écran allumé). Inconnu : jamais de superposition (règle n° 3).
     */
    fun foregroundProbe(): AttentionPolicy.ForegroundProbe {
        val pkg = lastForegroundPkg
        val age = android.os.SystemClock.elapsedRealtime() - lastForegroundAt
        if (!power.isInteractive || pkg == null || age !in 0..AttentionPolicy.FOREGROUND_FRESH_MS) {
            return AttentionPolicy.ForegroundProbe.UNKNOWN
        }
        // Lecture seule de valeurs déjà calculées : appelé du fil principal, aucune
        // requête au gestionnaire de paquets ici.
        return AttentionPolicy.ForegroundProbe(known = true, emergency = lastForegroundEmergency)
    }

    private fun isEmergencyScreen(pkg: String): Boolean =
        AttentionPolicy.isEmergencyScreen(pkg, systemPackages.exemptions().emergency, systemPackages.notScreenTime())

    /**
     * Notre appli est devant : jamais recouverte quand elle est seule, qu'un SOS est en cours, ou
     * qu'elle vient de s'ouvrir (le temps d'appuyer sur SOS). Laissée à côté d'une appli bloquée,
     * elle ne la rend pas utilisable pour autant ; l'écran de pause propose lui aussi le 112.
     */
    private fun ownAppProtected(now: Long): Boolean {
        if (tracker.besides(now).isEmpty() || now - tracker.foregroundSince < OWN_APP_HOLD_MS) return true
        val sos = runCatching { store.localSos }.getOrNull() ?: return false
        return AttentionPolicy.sosInFront(true, sos.startedElapsedMs, sos.boot, BootClock.bootCount(context), SystemClock.elapsedRealtime())
    }

    /** Même décision pour la pause et la consultation, sans armer ni consommer un avertissement. */
    private fun decide(
        pkg: String, now: Long, today: String, rules: RuleSet, clock: PolicyEngine.Clock,
        exemptions: SystemExemptions, usage: Map<String, Long>, others: SharedUsage.Others?, totals: QuotaUsage.Totals,
    ): Decision {
        val category = categoryOf(pkg)
        val decision = PolicyEngine.evaluate(
            pkg = pkg,
            category = category,
            rules = rules,
            clock = clock,
            vacationActive = false,   // déjà appliqué par forVacation
            pauseActive = cache.pauseActive,
            usagePkgMs = (usage[pkg] ?: 0L) + SharedUsage.appMs(others, today, pkg),
            usageCatMs = category?.let { totals.byCategory[it] } ?: 0L,
            usageTotalMs = totals.totalMs,
            emergencyAllow = exemptions.emergency,
            approvedPackages = approvedBaselineFor(pkg, pkg in exemptions.essential),
            essentialSystem = exemptions.essential,
            grace = GraceState.parse(cache.graceState).input(now, today, pkg),
        )
        if (decision.reason != BlockReason.PAUSED) return decision
        val end = cache.pauseInfo().untilEpochMs ?: return decision
        val time = Instant.ofEpochMilli(end).atZone(ZoneId.systemDefault())
        return decision.copy(pauseEndMinute = time.hour * 60 + time.minute, pauseEndMs = end)
    }

    /** Décision pour l'app actuellement au premier plan (null = rien à recouvrir). */
    fun evaluateForeground(now: Long = System.currentTimeMillis()): Evaluation? = synchronized(lock) {
        if (!usageAccess.hasUsageAccess()) { TodayStatus.clear(); bootstrapped = false; lastForegroundPkg = null; return null }
        // Écran éteint : rien à recouvrir, aucune lecture (batterie), aucun temps compté.
        if (!power.isInteractive) {
            lastForegroundPkg = null
            if (bootstrapped) tracker.setScreenOn(false, now)
            return null
        }
        pump(now)
        tracker.setScreenOn(true, now)
        persistSignOfLife(now)
        publishToday(now)
        // LOT 19 : premier plan connu AVANT les sorties anticipées (écran verrouillé,
        // appel) : le composeur d'urgence ouvert depuis l'écran verrouillé compte.
        val inFront = tracker.foregroundPackage(now)
        // Écran partagé : le composeur ouvert sur une moitié de l'écran compte aussi.
        lastForegroundEmergency = tracker.onScreen(now).any(::isEmergencyScreen)
        lastForegroundPkg = inFront
        lastForegroundAt = android.os.SystemClock.elapsedRealtime()
        if (keyguard.isKeyguardLocked) return null     // écran verrouillé (appel d'urgence du verrou)
        if (callInProgress()) return null              // ne jamais gêner un appel
        val pkg = inFront ?: return null
        if (lastForegroundEmergency) return null       // composeur ou SOS du téléphone à l'écran, même sur une moitié
        if (pkg == context.packageName && ownAppProtected(now)) return null    // notre propre app
        // Appui sur « Appel d'urgence » / « Accueil » : on laisse le composeur passer
        // devant. Si, 3 s après, l'appli recouverte est toujours là (lancement bloqué
        // sans exception), l'attente s'arrête et l'écran de pause revient avec une
        // consigne : rien ne disparaît sans effet.
        var failedDismiss: DismissHold.Kind? = null
        if (dismissHold.active(now, tracker.foregroundSince)) {
            failedDismiss = tracker.onScreen(now)
                .firstNotNullOfOrNull { dismissHold.silentFailure(now, it, tracker.foregroundSince) } ?: return null
            dismissHold.cancel()
        }

        // Bonus de la veille encore en cache (hors ligne à minuit) : ignorés.
        val dayRules = this.rules.forDay(dayStart)
        val exemptions = systemPackages.exemptions()
        val local = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault())
        val today = local.toLocalDate().toString()
        val rules = dayRules.forVacation(today)
        val clock = PolicyEngine.Clock(local.dayOfWeek.value % 7, local.hour * 60 + local.minute)
        val usage = tracker.usageSnapshot(now)
        val others = otherDevices
        val totals = SharedUsage.total(
            QuotaUsage.computeByScreen(tracker.usageByScreen(now), ::categoryOf, rules, exemptions::isExempt), others, today,
        )

        fun evaluate(pkg: String, mayWarn: Boolean): Evaluation {
            val decision = decide(pkg, now, today, rules, clock, exemptions, usage, others, totals)
            warned.entries.removeAll { (key, w) -> key == w.key(pkg) && w.rearmed(pkg, decision) }
            val warning = if (mayWarn) UpcomingWarning.due(pkg, decision, warned.keys)?.also { warned[it.key(pkg)] = it } else null
            return Evaluation(pkg, decision, PauseScreenModel.of(pkg, labelOf(pkg), decision, ledger, now)?.copy(young = young), warning, failedDismiss)
        }

        val front = evaluate(pkg, mayWarn = true)
        if (front.screen != null) return front
        // Écran partagé, fenêtres : une appli bloquée à côté de celle de devant l'est aussi. L'écran de
        // pause la nomme, et l'enfant reste prévenu avant la fin de son temps.
        var warning = front.warning
        for (other in tracker.besides(now)) {
            if (other == context.packageName) continue
            val beside = evaluate(other, mayWarn = warning == null)
            if (beside.screen != null) return beside
            warning = warning ?: beside.warning
        }
        front.copy(warning = warning)
    }

    /**
     * L'écran de pause vient d'être affiché / retiré au-dessus de [foregroundPkg].
     * Appelé par la BOUCLE (fil de calcul), jamais par le fil principal. Le temps
     * passé devant l'écran de pause ne compte pas dans les limites ; un « signe de
     * vie » est enregistré toutes les 30 s pour qu'une mort du processus ne retire
     * pas des heures d'usage. Au-dessus des Réglages, Android MASQUE l'écran de
     * pause : il n'est alors pas compté comme affiché (le temps compte).
     */
    fun onPauseScreenShown(displayed: Boolean, foregroundPkg: String?, now: Long = System.currentTimeMillis()) {
        synchronized(lock) {
            // Réglages ouverts sur une moitié de l'écran : Android masque l'écran de pause partout.
            val masked = SystemExemptions.overlayMaskedBySystem(foregroundPkg) ||
                tracker.onScreen(now).any(SystemExemptions::overlayMaskedBySystem)
            val shown = displayed && !masked
            if (shown == pauseScreenShown) {
                if (shown && now - lastHeartbeatPersist >= HEARTBEAT_MS) {
                    blocked.heartbeat(now)
                    persistBlocked(now)
                }
                return
            }
            pauseScreenShown = shown
            tracker.setBlockShown(shown, now)
            if (shown) { blocked.shown(now); blocked.heartbeat(now) } else blocked.hidden(now)
            persistBlocked(now)
        }
    }

    private fun persistBlocked(now: Long) {
        lastHeartbeatPersist = now
        if (store.isEnrolled) cache.blockedIntervals = blocked.serialize()
    }

    /**
     * LOT 16 — Temps d'écran du jour pour l'anneau de l'accueil : MÊME calcul que la
     * limite globale de l'écran de pause (QuotaUsage, limite du jour bonus compris),
     * toutes les [TODAY_PUBLISH_MS] et dès un changement sur l’accueil. Sous [lock] (appelé par la boucle).
     */
    private fun publishToday(now: Long) {
        val selected = TodayStatus.selected
        val onHome = tracker.foregroundPackage(now) == context.packageName
        val pause = onHome && cache.pauseActive
        val changed = onHome && (!wasHome || selected != lastChoice || pause != lastPause ||
            now / 60_000 != lastTodayPublish / 60_000)
        wasHome = onHome
        if (!changed && now - lastTodayPublish in 0 until TODAY_PUBLISH_MS) return
        lastChoice = selected
        lastPause = pause
        lastTodayPublish = now
        runCatching {
            val source = this.rules
            val rules = source.forDay(dayStart)
            val local = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault())
            val exemptions = systemPackages.exemptions()
            val own = QuotaUsage.computeByScreen(tracker.usageByScreen(now), ::categoryOf, rules, exemptions::isExempt)
            val today = local.toLocalDate().toString()
            val usage = tracker.usageSnapshot(now)
            val limited = rules.appRules.filter { it.targetType == "package" && it.action == "limit" }.map { it.targetValue }
            ownShare = SharedUsage.Share(today, own.totalMs, own.byCategory, limited.associateWith { usage[it] ?: 0L }.filterValues { it > 0L }, now)
            val others = otherDevices
            val totals = SharedUsage.total(own, others, today)
            val choices = apps.filterNot { exemptions.isExempt(it.pkg) }
            val app = choices.firstOrNull { it.pkg == selected } ?: choices.firstOrNull { it.game }
            val play = if (!onHome || app == null || source === RuleSet.EMPTY || categoryOf(app.pkg) == null) null else {
                val clock = PolicyEngine.Clock(local.dayOfWeek.value % 7, local.hour * 60 + local.minute)
                val decision = decide(app.pkg, now, today, rules.forVacation(today), clock, exemptions, usage, others, totals)
                TodayStatus.Play(app, decision)
            }
            TodayStatus.publish(
                TodayStatus.Snapshot(
                    usedMs = totals.totalMs,
                    limitMinutes = PolicyEngine.effectiveGlobalLimitMinutes(rules, local.dayOfWeek.value % 7),
                    atWallMs = now,
                    dayStartMs = local.toLocalDate().atStartOfDay(local.zone).toInstant().toEpochMilli(),
                    othersMs = SharedUsage.othersMs(others, today),
                    earlierMs = SharedUsage.earlierMs(others, today),
                    needsChoice = app == null && choices.isNotEmpty(),
                    apps = choices, play = play, rules = source.takeUnless { it === RuleSet.EMPTY },
                ),
            )
        }.onFailure { TodayStatus.clear() }
    }

    /**
     * LOT 16 — « Demander du temps en plus » depuis l'accueil : la MÊME demande « pour
     * tout » que l'écran de pause (registre partagé : une seule à la fois, statut relu
     * par [pollRequests], affiché aussi sur l'écran de pause). Hors du fil principal.
     */
    suspend fun requestGlobalExtraTime(client: PolicyClient): Boolean = sendRequest(
        client,
        PauseScreenModel(
            pkg = context.packageName,
            reason = BlockReason.LIMIT_GLOBAL,
            appLabel = null,
            untilMinuteOfDay = null,
            limitMinutes = null,
            request = RequestAction.EXTRA_TIME_GLOBAL,
            requestState = RequestState.NONE,
            graceMinutes = null,
        ),
    )

    /** État de la demande « pour tout » (accueil). Hors du fil principal (verrou de la boucle). */
    fun globalExtraTimeState(now: Long = System.currentTimeMillis()): RequestState =
        synchronized(lock) { ledger.state(RequestAction.EXTRA_TIME_GLOBAL, null, now) }

    /**
     * Appui sur « Appel d'urgence » ou « Retour à l'accueil » au-dessus de
     * [coveredPkg] : retrait immédiat, sans verrou.
     */
    fun onDismissRequested(coveredPkg: String?, kind: DismissHold.Kind, now: Long = System.currentTimeMillis()) {
        dismissHold.start(now, coveredPkg, kind)
        uiGen.bump()
    }

    /** Le composeur ou l'accueil n'a pas pu s'ouvrir : la règle normale reprend aussitôt. */
    fun cancelDismiss() {
        dismissHold.cancel()
        uiGen.bump()
    }

    /** Lanceur SYSTÈME pour le bouton « Retour à l'accueil » (null = laisser Android choisir). */
    fun homeForButton(): String? = systemPackages.homeForButton()

    /** L'appareil peut-il appeler ? (libellé honnête du bouton d'urgence) */
    fun canPlaceCalls(): Boolean = systemPackages.canPlaceCalls()

    /**
     * L'enfant prend sa prolongation « encore X minutes » pour l'appli et le
     * motif de [model]. Renvoie la durée accordée, ou null si aucune n'est
     * disponible (déjà prise, désactivée). Sans le verrou de la boucle ; un
     * double appui ne compte qu'une fois.
     */
    fun useGrace(model: PauseScreenModel, now: Long = System.currentTimeMillis()): Int? = synchronized(graceLock) {
        if (!store.isEnrolled) return null
        val minutes = model.graceMinutes ?: return null
        val today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate().toString()
        val state = GraceState.parse(cache.graceState)
        val input = state.input(now, today, model.pkg)
        if (input.active) return null                     // déjà en cours (double appui)
        if (PolicyEngine.graceOffered(rules.policy, input) == null) return null
        cache.graceState = state.use(now, today, minutes, model.pkg, model.reason).serialize()
        uiGen.bump()
        minutes
    }

    /**
     * Envoie la demande proposée par l'écran de pause [model]. true = envoyée (ou
     * déjà en cours). Le statut est ensuite relu par [pollRequests]. Un double
     * appui n'envoie qu'une demande ([InFlightRequests]).
     */
    suspend fun sendRequest(client: PolicyClient, model: PauseScreenModel): Boolean {
        val action = model.request ?: return false
        val deviceId = SupervisionStore.current.value?.deviceId ?: return false
        if (!inFlight.tryAcquire(action, model.pkg)) return true
        try {
            val already = synchronized(lock) { ledger.state(action, model.pkg, System.currentTimeMillis()) }
            if (already != RequestState.NONE) return true
            val payload = JSONObject()
            when (action) {
                RequestAction.EXTRA_TIME_APP ->
                    payload.put("minutes", RequestAction.EXTRA_MINUTES).put("scope", "app").put("package_name", model.pkg)
                RequestAction.EXTRA_TIME_GLOBAL ->
                    payload.put("minutes", RequestAction.EXTRA_MINUTES).put("scope", "global")
                RequestAction.APPROVE_NEW_APP ->
                    payload.put("package_name", model.pkg).put("reason", RequestAction.REASON_NEW_APP)
                RequestAction.UNBLOCK_APP ->
                    payload.put("package_name", model.pkg).put("reason", RequestAction.REASON_BLOCKED)
            }
            val id = client.createRequest(action.kind, payload, null) ?: return false
            Unenrollment.ifStillEnrolled(deviceId) {
                synchronized(lock) {
                    ledger.add(id, action, model.pkg, System.currentTimeMillis())
                    cache.requestLedger = ledger.serialize()
                }
            }
            return true
        } finally {
            inFlight.release(action, model.pkg)
        }
    }

    /**
     * Limite commune : échange du temps du jour avec les autres appareils de l'enfant, à la
     * cadence de [SharedUsage.due]. [now] = SystemClock.elapsedRealtime(). [force] : les règles
     * viennent de changer (le parent a pu activer ou couper la limite commune).
     */
    suspend fun shareUsage(client: PolicyClient, now: Long, force: Boolean) {
        val deviceId = SupervisionStore.current.value?.deviceId ?: return
        val share = ownShare ?: return
        if (!force && !SharedUsage.due(now, lastShareAt, otherDevices, share, System.currentTimeMillis())) return
        lastShareAt = now
        val others = client.shareUsage(share) ?: return
        Unenrollment.ifStillEnrolled(deviceId) {
            otherDevices = others
            cache.sharedUsage = SharedUsage.serialize(others)
        }
    }

    /**
     * Relit le statut des demandes en attente. true = une demande vient d'être
     * acceptée → l'appelant resynchronise les règles tout de suite.
     */
    suspend fun pollRequests(client: PolicyClient): Boolean {
        val deviceId = SupervisionStore.current.value?.deviceId ?: return false
        val ids = synchronized(lock) { ledger.prune(System.currentTimeMillis()); ledger.pendingIds() }
        if (ids.isEmpty()) return false
        val statuses = client.requestStatuses(ids) ?: return false
        return Unenrollment.ifStillEnrolled(deviceId) {
            synchronized(lock) {
                val now = System.currentTimeMillis()
                var approved = false
                for (s in statuses) if (ledger.update(s.id, s.status, now)) approved = true
                // Demande supprimée côté serveur (ex. effacement RGPD) : on l'oublie.
                val known = statuses.map { it.id }.toSet()
                for (id in ids) if (id !in known) ledger.update(id, "cancelled", now)
                cache.requestLedger = ledger.serialize()
                approved
            }
        } ?: false
    }

    /**
     * Mode Renforcé : suspend les apps en blocage STATIQUE (règle d'app `block`
     * ou catégorie `block`), hors composants d'urgence. Un accueil tiers (niveau
     * « essentiel ») y reste soumis. Les blocages dynamiques (horaires, quotas)
     * restent gérés par l'écran de pause. Appeler après chaque synchro complète.
     */
    fun applyStaticSuspensions(reinforced: ReinforcedEnforcer, installed: Set<String>) {
        if (!reinforced.isDeviceOwner()) return
        val rules = this.rules.forDay(LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli())
        val exemptions = systemPackages.exemptions()
        val toBlock = mutableListOf<String>()
        val toUnblock = mutableListOf<String>()
        for (p in installed) {
            if (p in exemptions.emergency) { toUnblock += p; continue }
            val appRule = PolicyEngine.appRuleFor(rules, p)
            if (appRule?.action == "always_allow" || appRule?.action == "allow") { toUnblock += p; continue }
            val catRule = PolicyEngine.categoryRuleFor(rules, AppMeta.resolve(pm, p)?.second)
            val blocked = appRule?.action == "block" || catRule?.action == "block"
            if (blocked) toBlock += p else toUnblock += p
        }
        reinforced.applySuspensions(toBlock, toUnblock)
    }

    // --- Internes -----------------------------------------------------------

    /**
     * Lecture des événements depuis le dernier passage ; RECONSTRUCTION complète au
     * démarrage, à tout changement d'heure ou de fuseau, ou si l'horloge recule ;
     * simple passage de jour à un vrai minuit ([UsageClock.refresh]).
     */
    private fun pump(now: Long) {
        val zone = ZoneId.systemDefault()
        val elapsed = SystemClock.elapsedRealtime()
        val clockChanged = clockWatch.changed(now, elapsed, zone.id)
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()
        when (UsageClock.refresh(bootstrapped, clockChanged, now, lastQueryEnd, today, dayStart)) {
            UsageClock.Refresh.REBUILD -> rebuild(now, today, elapsed)
            UsageClock.Refresh.ROLLOVER -> {
                // Vrai minuit : compteurs à zéro, état observé en direct conservé,
                // puis lecture des événements depuis la dernière lecture.
                val countFrom = CollectionWindows.quotaCountFrom(today, store.enrolledAt, now)
                tracker.rollover(countFrom)
                blocked.dropBefore(countFrom)
                warned.clear()
                dayStart = today
                val from = lastQueryEnd - READ_OVERLAP_MS
                tracker.apply(read(from, now), from)
            }
            UsageClock.Refresh.INCREMENTAL -> {
                val from = lastQueryEnd - READ_OVERLAP_MS
                tracker.apply(read(from, now), from)
            }
        }
        lastQueryEnd = now
    }

    /**
     * Reconstruit l'état et le temps du jour en REJOUANT les événements (jamais de
     * remise à zéro sans rejeu) : appairage borné par [UsageClock] (heure reculée
     * avant l'appairage : on compte depuis minuit), périodes passées devant l'écran
     * de pause, redémarrage du téléphone (STARTUP synthétique : avant Android 10
     * le système ne le signale pas).
     */
    private fun rebuild(now: Long, today: Long, elapsed: Long) {
        val enrolledAt = store.enrolledAt
        val countFrom = CollectionWindows.quotaCountFrom(today, enrolledAt, now)
        val from = maxOf(CollectionWindows.quotaFloor(enrolledAt, now), now - BOOTSTRAP_WINDOW_MS)
        if (!bootstrapped && !pauseScreenShown) {
            // Démarrage du processus : une période d'affichage restée ouverte (processus
            // tué) est close à son dernier signe de vie, pas maintenant.
            blocked.closeAtLastSignOfLife()
        } else if (pauseScreenShown) {
            blocked.heartbeat(now)
        }
        blocked.dropBefore(countFrom)
        val events = ArrayList<ForegroundTracker.Event>()
        events += read(from, now)
        events += blocked.toEvents(now)
        // Redémarrage du téléphone (synthétique : avant Android 10 le système ne le
        // signale pas), clos au dernier signe de vie connu de l'ANCIEN démarrage.
        events += ForegroundTracker.syntheticStartupEvents(now - elapsed, from, cache.lastSignOfLife.takeIf { it > 0L })
        tracker.reset(countFrom)
        tracker.apply(events, from)
        // Écran de pause affiché en ce moment : la période reste ouverte.
        if (pauseScreenShown) tracker.setBlockShown(true, now)
        if (today != dayStart) warned.clear()
        dayStart = today
        bootstrapped = true
        persistBlocked(now)
    }

    private fun read(from: Long, to: Long): List<ForegroundTracker.Event> {
        val out = ArrayList<ForegroundTracker.Event>()
        val events = usm.queryEvents(from, to) ?: return out
        val ev = UsageEvents.Event()
        while (events.getNextEvent(ev)) {
            val type = ForegroundTracker.typeOf(ev.eventType) ?: continue
            out += ForegroundTracker.Event(type, ev.packageName, ev.className, ev.timeStamp)
        }
        return out
    }

    /**
     * Appel téléphonique en cours ou qui sonne ? Lu sur le mode audio (aucune
     * autorisation). TelephonyManager.callState n'est lisible sans autorisation
     * qu'avant Android 12 : simple complément, ignoré s'il échoue.
     */
    private fun callInProgress(): Boolean {
        val mode = runCatching { audio.mode }.getOrNull()
        val telephony = runCatching {
            val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
            @Suppress("DEPRECATION")
            tm.callState
        }.getOrNull()
        return CallGuard.callInProgress(mode, telephony)
    }

    private fun categoryOf(pkg: String): String? {
        if (!categories.containsKey(pkg)) resolveMeta(pkg)
        return categories[pkg]
    }

    private fun labelOf(pkg: String): String? {
        if (!labels.containsKey(pkg)) resolveMeta(pkg)
        return labels[pkg]
    }

    private fun resolveMeta(pkg: String) {
        val meta = AppMeta.resolve(pm, pkg)
        labels[pkg] = meta?.first
        categories[pkg] = meta?.second
    }

    /**
     * Android 8 à 9 : aucun événement d'arrêt ou de redémarrage. Un « signe de
     * vie » (heure murale) est enregistré au plus toutes les 30 s, écran allumé :
     * après un redémarrage, la session ouverte est close à ce signe de vie (pas au
     * dernier événement, qui peut dater de bien avant l'extinction).
     */
    private fun persistSignOfLife(now: Long) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return
        if (now - lastSignOfLifePersist < HEARTBEAT_MS) return
        lastSignOfLifePersist = now
        if (store.isEnrolled) cache.lastSignOfLife = now
    }

    /**
     * Base de validation pour [pkg] (null = la validation ne le concerne pas). Un
     * accueil tiers ([essential]) est candidat même sans icône de lancement.
     */
    private fun approvedBaselineFor(pkg: String, essential: Boolean): Set<String>? {
        if (!approvedLoaded) {
            approvedSnapshot = if (cache.hasBaseline) cache.approvedPackages else null
            approvedLoaded = true
        }
        val approved = approvedSnapshot ?: return null   // (le moteur vérifie lui-même block_new_apps)
        val candidate = newAppCandidates.getOrPut(pkg) {
            ApprovedApps.baselineFor(emptySet(), systemPackages.isLaunchable(pkg), systemPackages.isSystemApp(pkg), essential) != null
        }
        return if (candidate) approved else null
    }

    private companion object {
        const val BOOTSTRAP_WINDOW_MS = 24 * 3_600_000L
        const val READ_OVERLAP_MS = 2_000L
        const val HEARTBEAT_MS = 30_000L
        /** Notre appli vient de s'ouvrir à côté d'une autre : le temps d'y appuyer sur SOS. */
        const val OWN_APP_HOLD_MS = 60_000L
        const val SYNC_WHILE_PAUSED_MS = 15_000L
        const val SYNC_WHILE_ACTIVE_MS = 60_000L
        /** LOT 16 : cadence de publication du temps du jour (anneau de l'accueil). */
        const val TODAY_PUBLISH_MS = 15_000L
    }
}
