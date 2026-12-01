package fr.controleparental.child.enforce

import android.app.KeyguardManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.media.AudioManager
import android.os.PowerManager
import android.os.SystemClock
import android.telephony.TelephonyManager
import fr.controleparental.child.data.AppMeta
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.data.UsageStatsCollector
import fr.controleparental.child.service.Unenrollment
import java.time.Instant
import java.time.ZoneId
import org.json.JSONObject

/**
 * LOT 2 / 13a — Orchestration de l'application des règles côté appareil (couche
 * Android). Toute la logique est déléguée à des objets PURS testés en JVM :
 * [ForegroundTracker] (appli au premier plan + temps du jour), [QuotaUsage] (ce qui
 * compte dans les limites), [SystemExemptions], [CallGuard], [PolicyEngine],
 * [PauseScreenModel], [RequestLedger], [GraceState].
 *
 * À chaque passage (~1 s, écran allumé) :
 *   1. lecture INCRÉMENTALE des événements d'usage depuis la lecture précédente
 *      (fenêtre large de 24 h au démarrage du service) → l'état « quelle appli est
 *      devant » est conservé entre deux passages, et le temps de la session en
 *      cours compte tout de suite dans les limites ;
 *   2. rien n'est recouvert si l'écran est éteint ou verrouillé, pendant un appel
 *      téléphonique, sur un composant exempté, ni juste après un appui sur
 *      « Appel d'urgence » ;
 *   3. décision du moteur, puis contenu de l'écran de pause et avertissement.
 *
 * Règle n° 3 (112 jamais gêné) : en cas de doute, on ne recouvre pas.
 */
class EnforcementManager(private val context: Context) {

    /** Résultat d'un passage : la décision, l'écran de pause à afficher, l'avertissement dû. */
    data class Evaluation(
        val pkg: String,
        val decision: Decision,
        val screen: PauseScreenModel?,
        val warning: UpcomingWarning?,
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

    /** Verrou unique : la boucle (fil de calcul) et les boutons (fil principal) se croisent. */
    private val lock = Any()

    @Volatile private var rules: RuleSet = RuleSet.EMPTY
    @Volatile private var lastSyncAt = 0L          // SystemClock.elapsedRealtime()
    @Volatile private var pauseScreenShown = false

    private val tracker = ForegroundTracker()
    private var bootstrapped = false
    private var lastQueryEnd = 0L
    private var dayStart = 0L
    private val blocked = BlockedIntervals.parse(cache.blockedIntervals)
    private val dismissHold = DismissHold()
    private var ledger = RequestLedger.parse(cache.requestLedger)
    private val warned = HashMap<String, UpcomingWarning>()

    // Métadonnées d'applis (catégorie, nom, « peut être une nouvelle appli ») :
    // gardées jusqu'à la prochaine synchro des règles.
    private val categories = HashMap<String, String?>()
    private val labels = HashMap<String, String?>()
    private val newAppCandidates = HashMap<String, Boolean>()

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
        synchronized(lock) { categories.clear(); labels.clear(); newAppCandidates.clear() }
    }

    /**
     * Faut-il resynchroniser les règles sans attendre le cycle normal (~5 min) ?
     * Toutes les 15 s tant que l'écran de pause est affiché (l'enfant attend une
     * réponse : bonus, déblocage, fin de pause), toutes les minutes écran allumé.
     */
    fun syncDue(): Boolean {
        val age = SystemClock.elapsedRealtime() - lastSyncAt
        return when {
            pauseScreenShown -> age >= SYNC_WHILE_PAUSED_MS
            power.isInteractive -> age >= SYNC_WHILE_ACTIVE_MS
            else -> false
        }
    }

    /** Décision pour l'app actuellement au premier plan (null = rien à recouvrir). */
    fun evaluateForeground(now: Long = System.currentTimeMillis()): Evaluation? = synchronized(lock) {
        if (!usageAccess.hasUsageAccess()) { bootstrapped = false; return null }
        // Écran éteint : rien à recouvrir, aucune lecture (batterie), aucun temps compté.
        if (!power.isInteractive) {
            if (bootstrapped) tracker.setScreenOn(false, now)
            return null
        }
        pump(now)
        tracker.setScreenOn(true, now)
        if (keyguard.isKeyguardLocked) return null     // écran verrouillé (appel d'urgence du verrou)
        if (callInProgress()) return null              // ne jamais gêner un appel
        val pkg = tracker.foregroundPackage(now) ?: return null
        if (pkg == context.packageName) return null    // notre propre app
        // Appui sur « Appel d'urgence » / « Accueil » : on laisse le composeur passer devant.
        if (dismissHold.active(now, tracker.foregroundSince)) return null

        // Bonus de la veille encore en cache (hors ligne à minuit) : ignorés.
        val rules = this.rules.forDay(dayStart)
        val exemptions = systemPackages.exemptions()
        val zone = ZoneId.systemDefault()
        val local = Instant.ofEpochMilli(now).atZone(zone)
        val today = local.toLocalDate().toString()
        val clock = PolicyEngine.Clock(local.dayOfWeek.value % 7, local.hour * 60 + local.minute)
        val category = categoryOf(pkg)
        val usage = tracker.usageSnapshot(now)
        val totals = QuotaUsage.compute(usage, ::categoryOf, rules, exemptions::isExempt)

        val decision = PolicyEngine.evaluate(
            pkg = pkg,
            category = category,
            rules = rules,
            clock = clock,
            vacationActive = vacationActive(rules, today),
            pauseActive = cache.pauseActive,
            usagePkgMs = usage[pkg] ?: 0L,
            usageCatMs = category?.let { totals.byCategory[it] } ?: 0L,
            usageTotalMs = totals.totalMs,
            emergencyAllow = exemptions.emergency,
            approvedPackages = approvedBaselineFor(pkg),
            essentialSystem = exemptions.essential,
            grace = GraceState.parse(cache.graceState).input(now, today),
        )

        warned.entries.removeAll { (key, w) -> key == w.key(pkg) && w.rearmed(pkg, decision) }
        val warning = UpcomingWarning.due(pkg, decision, warned.keys)?.also { warned[it.key(pkg)] = it }
        Evaluation(pkg, decision, PauseScreenModel.of(pkg, labelOf(pkg), decision, ledger, now), warning)
    }

    /**
     * L'écran de pause vient d'être affiché / retiré (appelé par le contrôleur) :
     * le temps passé DEVANT l'écran de pause ne compte pas dans les limites.
     */
    fun onPauseScreenShown(shown: Boolean, now: Long = System.currentTimeMillis()) {
        synchronized(lock) {
            if (shown == pauseScreenShown) return
            pauseScreenShown = shown
            tracker.setBlockShown(shown, now)
            if (shown) blocked.shown(now) else blocked.hidden(now)
            if (store.isEnrolled) cache.blockedIntervals = blocked.serialize()
        }
    }

    /** Appui sur « Appel d'urgence » ou « Retour à l'accueil » : retrait immédiat. */
    fun onDismissRequested(now: Long = System.currentTimeMillis()) {
        synchronized(lock) { dismissHold.start(now) }
    }

    /**
     * L'enfant prend sa prolongation « encore X minutes ». Renvoie la durée
     * accordée, ou null si aucune n'est disponible (déjà prise, désactivée).
     */
    fun useGrace(now: Long = System.currentTimeMillis()): Int? = synchronized(lock) {
        if (!store.isEnrolled) return null
        val today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate().toString()
        val state = GraceState.parse(cache.graceState)
        val minutes = PolicyEngine.graceOffered(rules.policy, state.input(now, today)) ?: return null
        cache.graceState = state.use(now, today, minutes).serialize()
        minutes
    }

    /**
     * Envoie la demande proposée par l'écran de pause [model]. true = envoyée (ou
     * déjà en cours). Le statut est ensuite relu par [pollRequests].
     */
    suspend fun sendRequest(client: PolicyClient, model: PauseScreenModel): Boolean {
        val action = model.request ?: return false
        val deviceId = SupervisionStore.current.value?.deviceId ?: return false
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
     * ou catégorie `block`), hors exemptions. Les blocages dynamiques (horaires,
     * quotas) restent gérés par l'overlay. Appeler après chaque synchro de règles.
     */
    fun applyStaticSuspensions(reinforced: ReinforcedEnforcer, installed: Set<String>) {
        if (!reinforced.isDeviceOwner()) return
        val exemptions = systemPackages.exemptions()
        val toBlock = mutableListOf<String>()
        val toUnblock = mutableListOf<String>()
        for (p in installed) {
            if (p in exemptions.emergency) { toUnblock += p; continue }
            val appRule = PolicyEngine.appRuleFor(rules, p)
            if (appRule?.action == "always_allow" || appRule?.action == "allow") { toUnblock += p; continue }
            val catRule = PolicyEngine.categoryRuleFor(rules, AppMeta.resolve(pm, p)?.second)
            val blocked = appRule?.action == "block" || (catRule?.action == "block" && p !in exemptions.essential)
            if (blocked) toBlock += p else toUnblock += p
        }
        reinforced.applySuspensions(toBlock, toUnblock)
    }

    // --- Internes -----------------------------------------------------------

    /** Lecture des événements depuis le dernier passage (ou amorçage large). */
    private fun pump(now: Long) {
        val today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault())
            .toLocalDate().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        // Quotas : seul l'usage depuis l'appairage compte (LOT 12b).
        val enrolledAt = store.enrolledAt
        val countFrom = maxOf(today, enrolledAt)
        if (!bootstrapped || now < lastQueryEnd) {
            // Démarrage du service (ou horloge reculée) : fenêtre large, jamais
            // antérieure à l'appairage. Le temps n'est compté que depuis [countFrom].
            val from = maxOf(enrolledAt, now - BOOTSTRAP_WINDOW_MS)
            blocked.dropBefore(countFrom)
            tracker.reset(countFrom)
            tracker.apply(read(from, now) + blocked.toEvents(now), from)
            blocked.hidden(now)
            pauseScreenShown = false
            dayStart = today
            bootstrapped = true
        } else {
            if (today != dayStart) {
                // Minuit : compteurs à zéro, l'appli devant reste devant.
                tracker.rollover(countFrom)
                blocked.dropBefore(countFrom)
                warned.clear()
                dayStart = today
            }
            val from = lastQueryEnd - READ_OVERLAP_MS
            tracker.apply(read(from, now), from)
        }
        lastQueryEnd = now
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

    private fun vacationActive(rules: RuleSet, today: String): Boolean {
        val p = rules.policy ?: return false
        val from = p.vacationFrom ?: return false
        val until = p.vacationUntil ?: return false
        return from <= today && today <= until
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

    /** Base de validation pour [pkg] (null = la validation ne le concerne pas). */
    private fun approvedBaselineFor(pkg: String): Set<String>? {
        if (!cache.hasBaseline) return null   // (le moteur vérifie lui-même block_new_apps)
        val candidate = newAppCandidates.getOrPut(pkg) {
            ApprovedApps.baselineFor(emptySet(), systemPackages.isLaunchable(pkg), systemPackages.isSystemApp(pkg)) != null
        }
        return if (candidate) cache.approvedPackages else null
    }

    private companion object {
        const val BOOTSTRAP_WINDOW_MS = 24 * 3_600_000L
        const val READ_OVERLAP_MS = 2_000L
        const val SYNC_WHILE_PAUSED_MS = 15_000L
        const val SYNC_WHILE_ACTIVE_MS = 60_000L
    }
}
