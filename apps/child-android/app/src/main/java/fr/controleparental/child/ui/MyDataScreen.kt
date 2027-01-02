package fr.controleparental.child.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.core.content.ContextCompat
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.withStarted
import fr.controleparental.child.BuildConfig
import fr.controleparental.child.Config
import fr.controleparental.child.R
import fr.controleparental.child.attention.AttentionCoordinator
import fr.controleparental.child.data.AppMeta
import fr.controleparental.child.data.ChildProfileStore
import fr.controleparental.child.data.DeviceStatusCollector
import fr.controleparental.child.data.DirectMode
import fr.controleparental.child.data.LastUpload
import fr.controleparental.child.data.ReportPrefs
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.data.UsageStatsCollector
import fr.controleparental.child.enforce.BlockOverlay
import fr.controleparental.child.enforce.DialerIntent
import fr.controleparental.child.enforce.PolicyCache
import fr.controleparental.child.enforce.PolicyClient
import fr.controleparental.child.enforce.ReinforcedEnforcer
import fr.controleparental.child.enforce.RequestState
import fr.controleparental.child.enforce.TodayStatus
import fr.controleparental.child.filter.FilterCache
import fr.controleparental.child.filter.FilterClient
import fr.controleparental.child.filter.FilterDisclosure
import fr.controleparental.child.filter.LocalDnsVpnService
import fr.controleparental.child.location.BootClock
import fr.controleparental.child.location.GeofenceManager
import fr.controleparental.child.location.GeofencePolicy
import fr.controleparental.child.location.LocationClient
import fr.controleparental.child.location.LocationCoordinator
import fr.controleparental.child.location.LocationRepository
import fr.controleparental.child.location.SosCard
import fr.controleparental.child.location.SosDelivery
import fr.controleparental.child.location.SosFollowStore
import fr.controleparental.child.location.SosNotifier
import fr.controleparental.child.location.SosRealert
import fr.controleparental.child.location.SosRepeat
import fr.controleparental.child.location.SosScreen
import fr.controleparental.child.location.SosWindow
import fr.controleparental.child.safety.PrivacyPauseState
import fr.controleparental.child.safety.SafetyCache
import fr.controleparental.child.safety.SafetyClient
import fr.controleparental.child.safety.SafetyNotificationListener
import fr.controleparental.child.safety.SafetyPauseController
import fr.controleparental.child.safety.SafetyPauses
import fr.controleparental.child.service.AdminReceiver
import fr.controleparental.child.service.FgsPolicy
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.sync.DeviceWakeClient
import fr.controleparental.child.ui.model.ChatUi
import fr.controleparental.child.ui.model.Conversation
import fr.controleparental.child.ui.model.HideMessages
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.NotificationGroups
import fr.controleparental.child.attention.MessageReader
import fr.controleparental.child.NotificationIds
import fr.controleparental.child.ui.model.AgeProfile
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.ExtraTimeUi
import fr.controleparental.child.ui.model.FilterUi
import fr.controleparental.child.ui.model.ParentMessageUi
import fr.controleparental.child.ui.model.ParentMessages
import fr.controleparental.child.ui.model.PermissionKind
import fr.controleparental.child.ui.model.PermissionUi
import fr.controleparental.child.ui.model.RestrictedSettings
import fr.controleparental.child.ui.model.RulesSummary
import fr.controleparental.child.ui.model.SafetyUi
import fr.controleparental.child.ui.model.SettingsUi
import fr.controleparental.child.ui.model.SharedItems
import fr.controleparental.child.ui.model.SharedUi
import fr.controleparental.child.ui.model.SignalUi
import fr.controleparental.child.ui.model.SosTexts
import fr.controleparental.child.ui.model.SosUi
import fr.controleparental.child.ui.model.TodaySummary
import fr.controleparental.child.ui.model.ExpectedArrival
import fr.controleparental.child.ui.model.UiText
import fr.controleparental.child.ui.model.WeekSummary
import fr.controleparental.child.compliance.ComplianceModels
import fr.controleparental.child.ui.mydata.CallConsentUi
import fr.controleparental.child.ui.mydata.ComplianceTexts
import fr.controleparental.child.ui.mydata.MyDataPage
import fr.controleparental.child.ui.mydata.rememberComplianceController
import java.time.Instant
import java.time.ZoneId
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.delay
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import fr.controleparental.child.update.AppUpdater

/** LOT 14 — cadence de relecture de l'état du SOS affiché sur la carte. */
private const val SOS_STATE_POLL_MS = 4_000L

/** Part de la carte SOS à l'écran pour que l'enfant soit réputé avoir lu son état (LOT 14). */
private const val SOS_CARD_SEEN_FRACTION = 0.6f

/** LOT 16 — rafraîchissement des données de l'accueil (temps restant, dernier envoi). */
private const val HOME_REFRESH_MS = 20_000L

/**
 * Interface de l'enfant (« mes données ») — CONTRÔLEUR.
 *
 * Brique de légalité (RGPD art. 12-13, CNIL) : l'enfant voit, en langage clair, que la
 * supervision est active, EXACTEMENT ce qui est partagé (métadonnées / agrégats, jamais
 * le contenu), et peut activer lui-même les accès nécessaires.
 *
 * LOT 16 : ce fichier garde TOUS les états et mécanismes de l'écran d'origine (SOS et son
 * suivi, autorisations, filtre, bien-être, messages…) ; l'affichage passe à l'interface
 * en onglets ([ChildApp], ui/tabs), qui ne fait que lire [ChildUiState] et appeler
 * [ChildActions]. [topBanner] : bandeau « notifications coupées » de MainActivity.
 */
@Composable
fun MyDataScreen(
    enrollment: SupervisionStore.Enrollment,
    resumeTick: Int = 0,
    messagesAskedAt: Long = 0L,
    protectionsAskedAt: Long = 0L,
    coranAskedAt: Long = 0L,
    topBanner: @Composable () -> Unit = {},
) {
    val context = LocalContext.current
    // LOT 16 — onglet affiché (gardé à la rotation) ; l'accueil par défaut.
    var tab by rememberSaveable { mutableStateOf(ChildTab.HOME) }
    // LOT 16 — profil d'âge et prénom (synchro des réglages ci-dessous) : accueil adapté.
    val profileStore = remember { ChildProfileStore(context) }
    var profile by remember { mutableStateOf(profileStore.read(enrollment.deviceId)) }
    // LOT 21 — accord, « Mon journal », « Mes demandes », notes sur l'âge (ui/mydata).
    val compliance = rememberComplianceController(enrollment.deviceId, AgeProfile.fromWire(profile.ageProfile), resumeTick)
    val usage = remember { UsageStatsCollector(context) }
    var usageGranted by remember { mutableStateOf(usage.hasUsageAccess()) }

    // Re-vérifie l'accès à l'usage au retour des réglages.
    val usageSettings = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { usageGranted = usage.hasUsageAccess() }

    val overlay = remember { BlockOverlay(context) }
    var overlayGranted by remember { mutableStateOf(overlay.canDraw()) }
    val overlaySettings = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { overlayGranted = overlay.canDraw() }

    // LOT 13d — administrateur de l'appareil (verrouillage à distance) : étape
    // expliquée, écran système de confirmation ; état relu au retour.
    val enforcer = remember { ReinforcedEnforcer(context) }
    var adminGranted by remember { mutableStateOf(enforcer.canLock()) }
    val adminRequest = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { adminGranted = enforcer.canLock() }

    // LOT 13d — exemption de l'optimisation de batterie (relance fiable du service).
    val statusCollector = remember { DeviceStatusCollector(context) }
    var batteryGranted by remember { mutableStateOf(statusCollector.batteryUnrestricted() == true) }
    val batteryRequest = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { batteryGranted = statusCollector.batteryUnrestricted() == true }
    // LOT 37 — « Installer des applis inconnues » : nécessaire aux mises à jour automatiques.
    var installUpdatesGranted by remember { mutableStateOf(AppUpdater.canInstall(context)) }
    val installUpdatesSettings = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { installUpdatesGranted = AppUpdater.canInstall(context) }
    // Batterie « Restreinte » (Android 9+) : la supervision ne peut pas redémarrer
    // seule, même si elle est exemptée de l'optimisation de batterie.
    var bgRestricted by remember { mutableStateOf(isBackgroundRestricted(context)) }

    // App installée depuis un fichier (navigateur, gestionnaire de fichiers,
    // Android 13+) : certains réglages peuvent être grisés (« Paramètre restreint »).
    val fromFile = remember { installedFromFile(context) }
    fun openAppDetails() {
        runCatching {
            context.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)),
            )
        }
    }

    // Règles actives (lues depuis le cache chiffré, synchronisé par le service), relues à
    // chaque retour sur l'écran (LOT 16 : « Mes règles » et l'accueil restent à jour).
    val cachedRules = remember(resumeTick) {
        val json = PolicyCache(context).rulesJson
        if (json != null) runCatching { PolicyClient.parseRuleSet(JSONObject(json)) }.getOrNull() else null
    }

    var callLogGranted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG)
                == PackageManager.PERMISSION_GRANTED,
        )
    }
    // LOT 38 — accord sur les appels. Refus sans nouvelle fenêtre possible : l'écran d'accord
    // mène aux infos de l'application au lieu d'un bouton qui ne ferait rien.
    var callLogBlocked by remember { mutableStateOf(false) }
    val callLogPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        callLogGranted = granted
        callLogBlocked = !granted &&
            context.findActivity()?.shouldShowRequestPermissionRationale(Manifest.permission.READ_CALL_LOG) == false
        compliance.refreshCalls()
    }
    val callConsent by SupervisionStore.callConsents.collectAsState()
    val calls = compliance.calls(callConsent, callLogGranted, callLogBlocked)
    val callsShared = calls?.state == CallConsentUi.State.SHARED

    // --- LOT 3 — Localisation & SOS ------------------------------------------
    val scope = rememberCoroutineScope()
    val store = remember { SupervisionStore(context) }
    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) { runCatching { DeviceWakeClient.register(context) } }
    }
    val wakeStatus by DeviceWakeClient.statuses(context).collectAsState()
    val locationRepo = remember { LocationRepository(store) }
    val locationClient = remember { LocationClient(context) }

    var fineGranted by remember { mutableStateOf(locationClient.hasFine()) }
    // targetSdk ≥ 31 : FINE doit être demandée AVEC COARSE, sinon Android n'affiche
    // pas la fenêtre. L'enfant peut n'accorder que « approximative ».
    val finePermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        fineGranted = locationClient.hasFine()
        // Relance le service pour activer le type de premier plan `location`
        // (nécessite la permission au démarrage sur Android 14).
        if (fineGranted) SupervisionService.start(context, FgsPolicy.Origin.APP)
    }

    var bgGranted by remember { mutableStateOf(locationClient.hasBackground()) }
    val bgPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { bgGranted = locationClient.hasBackground() }

    // Réglage de partage actuel (affiché à l'enfant — transparence). Hors ligne : le
    // dernier réglage lu avec succès ; jamais lu → null → texte PRUDENT (rien minimisé).
    var locSettings by remember { mutableStateOf(locationRepo.cachedSettings()) }
    LaunchedEffect(resumeTick) {
        runCatching { locationRepo.settings() }.getOrNull()?.let { locSettings = it }
    }

    // Zones (geofences) : actives si position précise + arrière-plan accordées ET
    // alertes de zones activées (même politique que LocationCoordinator), QUEL QUE
    // SOIT le mode de partage de position. Une zone « existe » d'après le cache local
    // (hors ligne) OU la base (zones pas encore synchronisées).
    val geofenceManager = remember { GeofenceManager(context) }
    var zoneCount by remember { mutableStateOf(geofenceManager.registeredZoneCount()) }
    var expectedArrivals by remember(enrollment.deviceId) { mutableStateOf(emptyList<ExpectedArrival>()) }
    LaunchedEffect(resumeTick) {
        val remote = runCatching { locationRepo.geofencesOrNull() }.getOrNull() ?: return@LaunchedEffect
        zoneCount = maxOf(zoneCount, remote.size)
        expectedArrivals = remote.filter { it.notifyEnter }.mapNotNull { z -> z.expectedMinute?.let { ExpectedArrival(z.name, it, z.expectedDays) } }
    }

    // Bilan de la semaine : relu à chaque retour ; hors ligne, le dernier affiché reste.
    var week by remember { mutableStateOf(emptyList<UiText>()) }
    LaunchedEffect(resumeTick) {
        runCatching { PolicyClient(store).weekSummary() }.getOrNull()?.let { week = WeekSummary.sentences(it) }
    }

    // --- Messages : conversation avec les parents ----------------------------
    // Relue tant que l'application est à l'écran (avant : une seule fois, à la création de
    // l'écran — un message arrivé ensuite n'y paraissait jamais). « Lu » n'est posé que quand
    // l'onglet « Messages » est affiché. Notifications coupées : la pastille de l'onglet prévient.
    val messageClient = remember { PolicyClient(store) }
    var chat by remember { mutableStateOf(ChatUi()) }
    var unsentId by rememberSaveable { mutableStateOf<String?>(null) }   // identifiant et clé pas encore partis
    var unsentKey by rememberSaveable { mutableStateOf<String?>(null) }
    var messagesOpenedAt by rememberSaveable { mutableLongStateOf(0L) }
    LaunchedEffect(protectionsAskedAt) {
        if (protectionsAskedAt > 0) tab = ChildTab.SETTINGS
    }
    LaunchedEffect(coranAskedAt) {
        if (coranAskedAt > 0) { tab = ChildTab.CORAN; compliance.close() }
    }
    LaunchedEffect(messagesAskedAt) {
        if (messagesAskedAt > 0 && messagesAskedAt != messagesOpenedAt) {
            messagesOpenedAt = messagesAskedAt
            tab = ChildTab.MESSAGES
            compliance.close()
        }
    }
    val chatLifecycle = @Suppress("DEPRECATION") androidx.compose.ui.platform.LocalLifecycleOwner.current.lifecycle
    var legacy by remember { mutableStateOf(false) }
    var missingChatRpc by remember { mutableStateOf(false) }
    var lastOlderRevalidatedAtMs by remember { mutableLongStateOf(0L) }
    var actionErrorAtMs by remember { mutableLongStateOf(0L) }
    val chatLock = remember { Mutex() }
    fun cancelRemovedNotifications(removed: List<fr.controleparental.child.ui.model.ChatMessageUi>) {
        if (removed.isEmpty()) return
        val nm = NotificationManagerCompat.from(context)
        for (message in removed) {
            nm.cancel(NotificationIds.parentMessage(message.id))
            message.sourceCommandId?.let { command ->
                nm.cancel(NotificationIds.parentMessage(command))
                fr.controleparental.child.attention.AttentionCoordinator.forgetMessage(context, command)
            }
        }
        nm.cancel(NotificationGroups.SUMMARY_TAG, NotificationIds.PARENT_MESSAGE_COMMAND)
    }
    suspend fun readMessages(older: Boolean = false, opening: Boolean = false) = chatLock.withLock {
        val beforeItems = chat.items
        val before = if (older) beforeItems.lastOrNull() else null
        // Onglet quitté en pleine lecture : ce n'est pas une panne de réseau.
        val page = try {
            if (opening && tab == ChildTab.MESSAGES) Conversation.openingPage(messageClient::conversation)
            else messageClient.conversation(before)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
        if (page == null) {
            chat = chat.copy(offline = true, loadingOlder = false)
            return@withLock
        }
        // Remplacer toute la tranche relue, y compris les messages disparus du serveur.
        // Au-delà des 50 plus récents : revalider par lots de 40 au plus une fois par minute.
        val nowElapsed = BootClock.elapsedMs()
        var revalidatedOlderIds: Set<String>? = null
        val previous = if (older) {
            lastOlderRevalidatedAtMs = nowElapsed
            beforeItems
        } else {
            val slice = Conversation.olderSlice(beforeItems, page, opening)
            if (Conversation.shouldRevalidateOlder(slice.size, lastOlderRevalidatedAtMs, nowElapsed)) {
                val alive = runCatching { messageClient.existingMessageIds(Conversation.idsToCheck(slice)) }.getOrNull()
                if (alive != null) {
                    lastOlderRevalidatedAtMs = nowElapsed
                    revalidatedOlderIds = alive
                    Conversation.revalidated(slice, alive)
                } else slice
            } else slice
        }
        val items = Conversation.combine(page.items, previous)
        val disappeared = Conversation.disappeared(beforeItems, items, page, older, opening, revalidatedOlderIds)
        cancelRemovedNotifications(disappeared)
        legacy = Conversation.nextLegacy(legacy, page.modern, missingChatRpc)
        val unread = items.filter { !it.mine && !it.read }
        val opened = if (tab == ChildTab.MESSAGES) {
            ((if (opening) emptySet() else chat.openedUnread) + unread.map { it.id }).intersect(items.map { it.id }.toSet())
        } else emptySet()
        val keptError = Conversation.actionErrorAfterRead(
            chat.actionError, actionErrorAtMs, nowElapsed, disappeared.isNotEmpty(),
        )
        if (keptError == null) actionErrorAtMs = 0L
        chat = chat.copy(
            items = items, loaded = true, offline = false, loadingOlder = false,
            modern = page.modern && !legacy,
            more = if (!older && previous.isNotEmpty()) chat.more else page.more,
            openedUnread = opened,
            firstAtOpening = when {
                tab != ChildTab.MESSAGES -> null
                opening -> unread.lastOrNull()?.id
                else -> chat.firstAtOpening
            },
            actionError = keptError,
        )
        if (tab != ChildTab.MESSAGES || unread.isEmpty()) return@withLock
        val ids = unread.map { it.id }.toSet()
        if (!ids.chunked(50).all { messageClient.markMessagesRead(it) }) return@withLock
        chat = chat.copy(items = chat.items.map { if (it.id in ids) it.copy(read = true) else it })
        // Lus : ils ne seront plus notifiés (+ 1 ms : le serveur date au millionième), et leurs notifications s'en vont.
        val newest = unread.maxOf { it.sentAtMs }
        if (newest > (store.messageWatermark?.let(ParentMessages::epochMs) ?: 0L)) store.messageWatermark = ParentMessages.iso(newest + 1)
        val notifications = NotificationManagerCompat.from(context)
        ids.forEach { notifications.cancel(NotificationIds.parentMessage(it)) }
    }
    LaunchedEffect(chatLifecycle, tab) {
        chatLifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            var opening = true
            while (true) {
                readMessages(opening = opening)
                opening = opening && chat.offline
                delay(if (tab == ChildTab.MESSAGES) 5_000 else 15_000)
            }
        }
    }

    // --- LOT 4 — Filtrage du web (VpnService local) --------------------------
    val filterCache = remember { FilterCache(context) }
    val filterConfig = remember { FilterClient(store).fromCache(filterCache) }
    // État initial = état réel du tunnel (plus de « false » figé à chaque ouverture).
    // LOT 23 : filtrage ACTIVÉ (tunnel en service, ou suspendu un moment faute d'amont et qui repartira seul).
    var protections by remember { mutableStateOf(ReinforcedEnforcer.Status(isDeviceOwner = enforcer.isDeviceOwner())) }
    LaunchedEffect(resumeTick) {
        val cache = withContext(Dispatchers.IO) { PolicyCache(context) }
        while (true) {
            protections = withContext(Dispatchers.IO) { enforcer.status(cache) }
            delay(5_000)
        }
    }
    var filterOn by remember { mutableStateOf(LocalDnsVpnService.isActive) }
    // LOT 23 : l'état suit la RÉALITÉ tant que l'écran est ouvert (relu toutes les 2 s) : une
    // coupure par l'enfant, une suspension ou une reprise s'y voient sans rouvrir l'appli
    // (avant, la carte restait « accordé » après une coupure, jusqu'à la réouverture).
    LaunchedEffect(Unit) {
        while (true) {
            filterOn = LocalDnsVpnService.isActive
            delay(2_000)
        }
    }
    val vpnConsent = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { res ->
        if (res.resultCode == Activity.RESULT_OK) {
            LocalDnsVpnService.start(context); filterOn = true
        }
    }
    fun enableFilter() = FilterActivity.enable(context) { vpnConsent.launch(it) }

    // --- LOT 6 — Analyse de bien-être/sécurité ON-DEVICE (profil ado) --------
    // Transparence (K2) : l'ado voit que le texte de ses notifications est analysé
    // SUR L'APPAREIL, que seule une ALERTE de catégorie remonte (jamais le texte),
    // et il peut désactiver (retirer l'accès) ou mettre une PAUSE (K8). Rien pour
    // young_child (gradation par âge) : la section n'apparaît pas.
    val safetyCache = remember { SafetyCache(context) }
    val safetyClient = remember { SafetyClient(store) }
    var listenerEnabled by remember { mutableStateOf(SafetyNotificationListener.isEnabled(context)) }
    var teenProfile by remember { mutableStateOf(safetyCache.teenProfile) }
    var analysisEnabled by remember { mutableStateOf(safetyCache.analysisEnabled) }
    var mutualVisibility by remember { mutableStateOf(safetyCache.mutualVisibility) }
    var mySignals by remember { mutableStateOf<List<SafetyClient.MySignal>>(emptyList()) }
    // LOT 36 — la pause affichée est celle que l'écouteur applique (en mémoire, à l'instant où
    // elle change) ; le bouton (« Envoi… », échec) vit au niveau du processus.
    val safetyPauses = remember(enrollment.deviceId) { SafetyPauses.of(context, enrollment.deviceId) }
    val pauseButton by safetyPauses.state.collectAsState()
    val pauseKnown by PrivacyPauseState.state.collectAsState()
    val pauseCached = remember(enrollment.deviceId) { safetyCache.pauseActive }
    val pauseActive = pauseKnown ?: pauseCached
    // Relu à CHAQUE retour sur l'écran (ON_RESUME), pas seulement à sa création : l'ado
    // qui revient sans fermer l'appli lit l'état à jour (accès aux notifications accordé
    // entre-temps, analyse activée par ses parents…) — défaut S11.6 du téléphone virtuel.
    var safetyResumes by remember { mutableIntStateOf(0) }
    LifecycleResumeEffect(Unit) {
        safetyResumes++
        onPauseOrDispose { }
    }
    LaunchedEffect(safetyResumes) {
        if (safetyResumes <= 0) return@LaunchedEffect
        // LOT 16 : la même synchro relit le profil d'âge et le prénom (accueil jeune enfant
        // ou préado / ado), rattachés à l'appairage courant.
        safetyClient.syncSettings(safetyCache) { device, age, name -> profileStore.save(device, age, name) }
        profile = profileStore.read(enrollment.deviceId)
        if (Config.featureSafetySignals) {
            listenerEnabled = SafetyNotificationListener.isEnabled(context)
            teenProfile = safetyCache.teenProfile
            analysisEnabled = safetyCache.analysisEnabled
            mutualVisibility = safetyCache.mutualVisibility
            // Visibilité mutuelle (K6) : l'ado voit SES propres signaux (métadonnées).
            if (safetyCache.teenProfile && safetyCache.mutualVisibility) {
                mySignals = safetyClient.fetchMySignals()
            }
        }
    }
    val listenerSettings = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) {
        listenerEnabled = SafetyNotificationListener.isEnabled(context)
        // Rendre l'état visible au parent immédiatement (transparence).
        safetyPauses.reportStatus()
    }
    val showSafety = Config.featureSafetySignals && teenProfile

    // États relus à CHAQUE retour à l'écran (MainActivity.onResume) : un réglage
    // changé ailleurs (réglages ouverts à la main, autorisation retirée, batterie
    // « Restreinte »…) est affiché tel qu'il est, pas seulement au retour d'un lanceur.
    LaunchedEffect(resumeTick) {
        usageGranted = usage.hasUsageAccess()
        overlayGranted = overlay.canDraw()
        adminGranted = enforcer.canLock()
        batteryGranted = statusCollector.batteryUnrestricted() == true
        bgRestricted = isBackgroundRestricted(context)
        installUpdatesGranted = AppUpdater.canInstall(context)
        callLogGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) ==
            PackageManager.PERMISSION_GRANTED
        fineGranted = locationClient.hasFine()
        bgGranted = locationClient.hasBackground()
        listenerEnabled = SafetyNotificationListener.isEnabled(context)
    }

    var sosBusy by remember { mutableStateOf(false) }
    // LOT 24 — appui répété pendant un SOS en cours : renvoi du même SOS en cours, et
    // instant (temps écoulé) du dernier appui répété (« Ton SOS est déjà lancé »).
    var sosRepeatBusy by remember { mutableStateOf(false) }
    var sosRepeatShownAt by rememberSaveable { mutableStateOf<Long?>(null) }
    // LOT 24 — ce que l'enfant lit après un appui répété (prévenus à nouveau, déjà prévenus…).
    var sosRepeatNotice by remember { mutableStateOf<SosRealert.Notice?>(null) }
    LaunchedEffect(sosRepeatShownAt) {
        val at = sosRepeatShownAt ?: return@LaunchedEffect
        delay(SosRepeat.NOTICE_MS)
        if (sosRepeatShownAt == at) sosRepeatShownAt = null
    }
    // Échec d'envoi, lié au SOS TENTÉ (son id) : la lecture d'un AUTRE SOS (l'ancien,
    // suivi de nouveau après un refus) ne l'efface pas. Gardé à la rotation de l'écran ;
    // un refus CERTAIN (4xx) est aussi mémorisé sur le téléphone par startSos et relu
    // au (re)démarrage de l'écran (mort du processus, réouverture), plus bas.
    var sosFailedId by rememberSaveable { mutableStateOf<String?>(null) }
    // SOS dont le conseil d'appel est affiché : il reste affiché après une rotation ou
    // un changement de thème (même SOS), jusqu'à ce qu'un parent ait vu ou répondu.
    var sosAdvisedId by rememberSaveable { mutableStateOf<String?>(null) }
    // Appareil sans téléphonie (tablette Wi-Fi) : prévenu d'emblée ; appui sur un bouton
    // d'appel qui n'a rien pu ouvrir : prévenu aussi (jamais un bouton qui ne fait rien).
    val hasTelephony = remember {
        runCatching { context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY) }.getOrDefault(true)
    }
    var dialFailed by rememberSaveable { mutableStateOf(false) }
    // Mémoire locale du suivi (« Aide en route » vue, à confirmer) et état réel de l'écran.
    val sosFollow = remember { SosFollowStore(context) }
    val sosScreen = remember { SosScreen(context) }
    // Refus CERTAIN mémorisé (id tenté) : relu à chaque (re)démarrage de l'écran, avant
    // le suivi du SOS ci-dessous ; l'échec gardé à la rotation, s'il existe, prime.
    LaunchedEffect(Unit) {
        val nowWall = System.currentTimeMillis()
        sosFailedId = SosCard.failureAtStart(sosFailedId, sosFollow.failures(nowWall), nowWall)
    }
    // LOT 14 — l'app a été ouverte en TOUCHANT la notification « Aide en route » (SOS
    // courant ou précédent) : écran allumé et déverrouillé, l'enfant l'a vue. Mémorisée
    // puis confirmée au serveur (réessayée par la boucle du service si l'envoi échoue).
    // Une fois par ouverture (pas à la rotation, ni depuis les applis récentes).
    var helpTapHandled by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (helpTapHandled) return@LaunchedEffect
        helpTapHandled = true
        val tapped = SosNotifier.tappedHelpSosId(context.findActivity()?.intent) ?: return@LaunchedEffect
        tab = ChildTab.HOME     // LOT 16 : l'état du SOS se lit sur l'accueil
        sosFollow.markSeen(tapped, System.currentTimeMillis())
        sosFollow.removeWaiting(tapped)
        SosNotifier.markShown(tapped, SosDelivery.Stage.HELP_COMING)
        if (runCatching { locationRepo.sosAckShown(tapped) }.getOrDefault(false)) sosFollow.removeSeen(tapped)
    }
    // LOT 14 — état VRAI du SOS : lu sur le serveur, jamais supposé. Le SOS suivi
    // est le dernier SOS local, même rouvert après la fenêtre de diffusion (15 min)
    // ou un redémarrage : son état est suivi jusqu'à SosDelivery.FOLLOW_MAX_MS.
    // Temps écoulé local connu seulement dans le même démarrage.
    fun elapsedSince(sos: SupervisionStore.LocalSos): Long? =
        if (sos.boot == BootClock.bootCount(context)) (BootClock.elapsedMs() - sos.startedElapsedMs).coerceAtLeast(0L) else null
    var sosActive by remember { mutableStateOf(store.localSos) }
    // Un SOS « frais » (déclenché dans ce démarrage, dans la durée de suivi) est
    // affiché tout de suite ; un SOS plus ancien seulement si le serveur confirme
    // qu'il est encore ouvert (pas d'état périmé affiché à la réouverture).
    // Une nouvelle alerte ne doit jamais hériter de la réponse à la précédente.
    var sosConfirmed by remember(sosActive?.id) { mutableStateOf(false) }
    var sosSnapshot by remember(sosActive?.id) { mutableStateOf<SosDelivery.Snapshot?>(null) }
    var sosView by remember(sosActive?.id) { mutableStateOf<SosDelivery.View?>(null) }
    val lifecycle = @Suppress("DEPRECATION") androidx.compose.ui.platform.LocalLifecycleOwner.current.lifecycle
    val host = LocalView.current
    var visibleHelpId by remember { mutableStateOf<String?>(null) }
    // Part de la carte d’état du SOS réellement à l’écran (hors boutons fixes, carte pas sortie par
    // le défilement) ; null = pas encore mesurée.
    var sosCardFraction by remember { mutableStateOf<Float?>(null) }
    LaunchedEffect(sosActive?.id, lifecycle) {
        val active = sosActive ?: run { sosSnapshot = null; sosView = null; return@LaunchedEffect }
        val startElapsed = elapsedSince(active)
        val fresh = startElapsed?.let { it <= SosDelivery.FOLLOW_MAX_MS } == true
        // Écran ROUVERT sur un SOS déjà ancien : aucun état ni conseil déduit du seul
        // temps écoulé avant la première lecture (il est peut-être déjà pris en charge).
        val reopened = (startElapsed ?: Long.MAX_VALUE) >= SosDelivery.ADVISE_UNSENT_AFTER_MS
        // Conseil d'appel déjà affiché pour CE SOS avant la recréation de l'écran
        // (rotation, thème) : il reste affiché, avec ses boutons, sans attendre.
        val restored = SosCard.restoredView(active.id, sosAdvisedId)
        var last: SosDelivery.Snapshot? = null
        var unreadableSince: Long? = null
        var ackReported = false
        sosConfirmed = (fresh && !reopened) || restored != null
        sosSnapshot = null
        sosView = SosDelivery.view(null, if (reopened) null else startElapsed, null, previous = restored)
        while (true) {
            // Aucune lecture tant que l'écran n'est pas au premier plan : l'état n'est
            // relu (et « Aide en route » n'est signalée) que si l'enfant peut le voir.
            lifecycle.withStarted { }
            val read = runCatching { locationRepo.sosDeliveryState(active.id) }.getOrDefault(SosDelivery.Read.Error)
            val now = BootClock.elapsedMs()
            val elapsed = elapsedSince(active)
            // L'échec affiché ne concerne que le SOS TENTÉ : retiré seulement si le serveur
            // connaît CE SOS (jamais par la lecture de l'ancien SOS). Même règle pour le
            // refus mémorisé sur le téléphone (SosCard.failuresAfterRead) : seul celui de
            // CE SOS est effacé, et seulement par une lecture réussie.
            sosFailedId = SosCard.failedAfterRead(sosFailedId, active.id, read)
            if (read is SosDelivery.Read.Ok) sosFollow.removeFailure(active.id)
            when (read) {
                is SosDelivery.Read.Ok -> {
                    last = read.snapshot; unreadableSince = null
                    if (!fresh && !SosDelivery.followable(read.snapshot, elapsed)) { sosActive = null; return@LaunchedEffect }
                    sosFollow.signalHelpOnce(active.id, read.snapshot) { SosNotifier.vibrateHelp(context, sosScreen) }
                    sosConfirmed = true
                }
                SosDelivery.Read.Absent -> when {
                    // SOS ancien inconnu du serveur : rien à suivre.
                    !fresh -> { sosActive = null; return@LaunchedEffect }
                    // Toujours inconnu du serveur après le délai : l'envoi a échoué — on le
                    // DIT (avec les boutons d'appel) et on continue de vérifier.
                    last == null && !sosBusy && (elapsed ?: 0L) >= SosDelivery.ABSENT_MEANS_FAILED_AFTER_MS ->
                        sosFailedId = active.id
                    else -> if (unreadableSince == null) unreadableSince = now
                }
                SosDelivery.Read.Error -> if (unreadableSince == null) unreadableSince = now
            }
            val view = SosDelivery.view(
                last, if (reopened && last == null) null else elapsed,
                unreadableSince?.let { now - it }, previous = sosView,
            )
            sosSnapshot = last
            sosView = view
            sosAdvisedId = SosCard.advisedAfter(active.id, view, sosAdvisedId)
            if (fresh) sosConfirmed = true     // après la première tentative de lecture
            // L'enfant VOIT l'étape (écran au premier plan, carte dessinée, étape écrite) :
            // on le note pour ne pas le notifier une seconde fois, et « Aide en route »
            // est signalée au serveur (le parent sait que sa réponse est arrivée).
            if ((view.stage == SosDelivery.Stage.SEEN || view.stage == SosDelivery.Stage.HELP_COMING) &&
                lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
            ) {
                // Laisser passer la recomposition puis le dessin. Revérifier la fenêtre après
                // cette attente (appel, dialogue, changement d’application ou nouveau SOS).
                repeat(2) { withFrameNanos { } }
                val readable = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
                    host.hasWindowFocus() && sosActive?.id == active.id && sosFailedId == null &&
                    !sosBusy && sosScreen.cardCanBeSeen()
                if (view.stage == SosDelivery.Stage.SEEN) {
                    if (readable && (sosCardFraction ?: 0f) >= SOS_CARD_SEEN_FRACTION) {
                        SosNotifier.markShown(active.id, view.stage)
                    }
                } else if (last?.ackShown == true) {
                    SosNotifier.markShown(active.id, view.stage)
                    sosFollow.removeSeen(active.id)
                    sosFollow.removeWaiting(active.id)
                } else if (!ackReported) {
                    ackReported = sosFollow.confirmHelpBanner(active.id, visibleHelpId, readable, locationRepo::sosAckShown)
                }
            }
            if (view.stage == SosDelivery.Stage.RESOLVED) return@LaunchedEffect
            if (last != null && !SosDelivery.followable(last, elapsed)) return@LaunchedEffect
            // SOS récent jamais connu du serveur : pas de relecture au-delà de la durée de suivi.
            if (last == null && (elapsed ?: Long.MAX_VALUE) > SosDelivery.FOLLOW_MAX_MS) return@LaunchedEffect
            if (store.localSos?.id != active.id) return@LaunchedEffect    // un autre SOS a pris le relais
            delay(SOS_STATE_POLL_MS)
        }
    }

    // --- LOT 16 — Données de l'accueil et de « Partagé » -------------------------
    // Horloge de l'écran : temps restant (calculé par le moteur de règles), « dernier
    // envoi », état de la demande de temps — relus régulièrement et à chaque retour.
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(resumeTick) {
        while (true) {
            nowMs = System.currentTimeMillis()
            delay(minOf(HOME_REFRESH_MS, 60_000L - nowMs % 60_000L))
        }
    }
    val todaySnapshot by TodayStatus.state.collectAsState()
    // LOT 17 — dernier envoi (LastUpload, écrit par ReportRunner quel que soit le chemin)
    // et fréquence des relevés : relus à chaque envoi du service (même processus).
    val reportWritten by ReportPrefs.updates.collectAsState()
    val reportPrefs = remember { ReportPrefs(context) }
    val lastUploadAt = remember(nowMs, reportWritten) { LastUpload.read(context, enrollment.deviceId) }
    val reportIntervalMin = remember(nowMs, reportWritten) { reportPrefs.intervalMin(enrollment.deviceId) }
    // LOT 30 — console d'un parent ouverte en ce moment (échéance en mémoire, horloge monotone).
    val directWindow by DirectMode.window.collectAsState()
    val supervisionVisible = remember(nowMs, directWindow, resumeTick) { SupervisionService.supervisionVisible(context) }
    val directNow = remember(nowMs, directWindow, supervisionVisible) {
        DirectMode.showsLiveLine(
            directWindow, enrollment.deviceId, BootClock.elapsedMs(), supervisionVisible,
        )
    }

    // « Demander du temps en plus » : la demande « pour tout » du moteur de règles (même
    // registre que l'écran de pause : une seule à la fois, statut relu par le service).
    var extraState by remember { mutableStateOf(RequestState.NONE) }
    var extraSending by remember { mutableStateOf(false) }
    var extraFailed by remember { mutableStateOf(false) }
    LaunchedEffect(nowMs) {
        extraState = withContext(Dispatchers.Default) {
            runCatching { SupervisionService.enforcement?.globalExtraTimeState() }.getOrNull() ?: RequestState.NONE
        }
    }

    // --- Construction de l'état affiché -------------------------------------------
    val loc = locSettings
    val sosMinutes = (LocationCoordinator.MAX_SOS_LIVE_MS / 60_000L).toInt()
    val locationFacts = loc?.let {
        SharedItems.LocationFacts(
            off = !it.enabled || it.mode == "off",
            periodicMinutes = if (it.mode == "periodic") LocationCoordinator.periodicIntervalMinutes(it.periodicIntervalSec) else null,
            geofenceAlertsEnabled = it.geofenceAlertsEnabled,
        )
    }
    // Alertes de zones : réglage SÉPARÉ du partage de position (inconnu → inactives).
    val zonesActive = zoneCount > 0 && GeofencePolicy.shouldRegister(
        hasFineLocation = fineGranted,
        hasBackgroundLocation = bgGranted,
        geofenceAlertsEnabled = loc?.geofenceAlertsEnabled ?: false,
    )
    val sharedItems = SharedItems.compute(
        SharedItems.Facts(
            location = locationFacts,
            sosLiveMinutes = sosMinutes,
            zoneCount = zoneCount,
            zonesActive = zonesActive,
            expectedArrivals = expectedArrivals.map { it.name to it.minute },
            callLogFeature = calls != null,
            callLogShared = callsShared,
            filterFeature = Config.featureNetworkFilter,
            filterOn = filterOn,
            filterLogsAllSites = filterConfig?.policy?.logAllowed == true,
            showSafety = showSafety,
            analysisEnabled = analysisEnabled,
            listenerEnabled = listenerEnabled,
            pauseActive = pauseActive,
        ),
    )

    // Filtrage : phrases indépendantes (chacune traduite entière), jointes par une espace.
    val filterPolicy = filterConfig?.policy
    val filterDetails = listOfNotNull(
        when {
            filterPolicy == null -> null
            filterPolicy.whitelistOnly -> UiText.Res(R.string.permission_filter_whitelist)
            // LOT 13b : une catégorie sans liste de sites (armes, haine) ne bloque rien.
            FilterDisclosure.effectiveBlockedCategories(filterPolicy) > 0 -> FilterDisclosure.effectiveBlockedCategories(filterPolicy)
                .let { UiText.Plural(R.plurals.permission_filter_blocked_categories, it) }
            else -> null
        },
        if (filterPolicy?.safeSearch == true) UiText.Res(R.string.permission_filter_safe_search) else null,
    )
    val filterUi = if (Config.featureNetworkFilter) FilterUi(on = filterOn, hint = filterDetails) else null

    val pm = context.packageManager
    val dayStart = Instant.ofEpochMilli(nowMs).atZone(ZoneId.systemDefault()).let { it.toLocalDate().atStartOfDay(it.zone).toInstant().toEpochMilli() }
    val rules = todaySnapshot?.rules ?: cachedRules
    val rulesUi = remember(rules, filterUi, dayStart) {
        RulesSummary.of(rules?.forDay(dayStart), appLabel = { pkg -> runCatching { AppMeta.resolve(pm, pkg)?.first }.getOrNull() }, filter = filterUi,
            date = Instant.ofEpochMilli(nowMs).atZone(ZoneId.systemDefault()).toLocalDate())
    }
    val today = TodaySummary.of(rules, todaySnapshot?.takeIf { supervisionVisible && usageGranted }, nowMs, ZoneId.systemDefault())

    val permissions = buildList {
        add(
            PermissionUi(
                PermissionKind.USAGE, usageGranted, required = true,
                title = UiText.Res(R.string.permission_usage_title),
                explanation = UiText.Res(R.string.permission_usage_explanation),
                actionLabel = UiText.Res(if (usageGranted) R.string.permission_enabled else R.string.permission_enable_in_settings),
            ),
        )
        add(
            PermissionUi(
                PermissionKind.OVERLAY, overlayGranted, required = true,
                title = UiText.Res(R.string.permission_overlay_title),
                explanation = UiText.Res(R.string.permission_overlay_explanation),
                actionLabel = UiText.Res(if (overlayGranted) R.string.permission_enabled else R.string.permission_enable_in_settings),
            ),
        )
        add(
            PermissionUi(
                PermissionKind.DEVICE_ADMIN, adminGranted, required = true,
                title = UiText.Res(R.string.permission_device_admin_title),
                explanation = UiText.Res(R.string.permission_device_admin_explanation),
                actionLabel = UiText.Res(if (adminGranted) R.string.permission_enabled else R.string.permission_device_admin_action),
            ),
        )
        add(
            PermissionUi(
                PermissionKind.BATTERY, batteryGranted && !bgRestricted, required = true,
                title = UiText.Res(R.string.permission_battery_title),
                // « Restreinte » prime : Android empêche alors toute relance automatique.
                statusLabel = if (bgRestricted) UiText.Res(R.string.permission_battery_restricted_status) else null,
                explanation = UiText.Res(
                    if (bgRestricted) R.string.permission_battery_restricted_explanation else R.string.permission_battery_explanation,
                ),
                actionLabel = UiText.Res(
                    when {
                        bgRestricted -> R.string.open_app_info
                        batteryGranted -> R.string.permission_enabled
                        else -> R.string.permission_battery_action
                    },
                ),
            ),
        )
        add(
            PermissionUi(
                PermissionKind.INSTALL_UPDATES, installUpdatesGranted, required = true,
                title = UiText.Res(R.string.permission_updates_title),
                explanation = UiText.Res(R.string.permission_updates_explanation),
                actionLabel = UiText.Res(if (installUpdatesGranted) R.string.permission_enabled else R.string.permission_enable_in_settings),
            ),
        )
        add(
            PermissionUi(
                PermissionKind.LOCATION, fineGranted, required = true,
                title = UiText.Res(R.string.permission_location_title),
                explanation = UiText.Res(R.string.permission_location_explanation),
                actionLabel = UiText.Res(if (fineGranted) R.string.permission_enabled else R.string.permission_location_action),
            ),
        )
        if (Config.featureBackgroundLocation && fineGranted) {
            add(
                PermissionUi(
                    PermissionKind.BACKGROUND_LOCATION, bgGranted, required = false,
                    title = UiText.Res(R.string.permission_bg_location_title),
                    explanation = UiText.Res(R.string.permission_bg_location_explanation),
                    actionLabel = UiText.Res(if (bgGranted) R.string.permission_enabled else R.string.permission_bg_location_action),
                ),
            )
        }
        if (Config.featureNetworkFilter) {
            add(
                PermissionUi(
                    PermissionKind.FILTER, filterOn, required = true,
                    title = UiText.Res(R.string.permission_filter_title),
                    explanation = UiText.Joined(
                        listOf(UiText.Res(R.string.permission_filter_explanation)) + filterDetails,
                        separator = R.string.sentence_separator,
                    ),
                    actionLabel = UiText.Res(if (filterOn) R.string.permission_enabled else R.string.permission_filter_action),
                ),
            )
        }
        // LOT 38 — tant qu'elle manque, l'interrupteur « Partager le détail de mes appels » suffit :
        // un enfant qui a refusé ne garde pas sous les yeux un bouton « Autoriser ».
        if (calls != null && callLogGranted) {
            add(
                PermissionUi(
                    PermissionKind.CALL_LOG, granted = true, required = false,
                    title = UiText.Res(R.string.permission_call_log_title),
                    explanation = UiText.Res(R.string.permission_call_log_explanation),
                    actionLabel = UiText.Res(R.string.permission_enabled),
                ),
            )
        }
    }

    val sosViewNow = sosView
    val sosAdvice = sosViewNow?.advice ?: SosDelivery.Advice.NONE
    val sosShowsStage = sosFailedId == null && sosActive != null && sosViewNow != null && !sosBusy && sosConfirmed
    // LOT 24 — messages de l'appairage courant (PolicyClient), avec jour et heure d'envoi.
    val chatShown = chat.copy(items = chat.items.map { it.copy(sentWhen = ParentMessages.whenOf(it.sentAtMs, nowMs, ZoneId.systemDefault())) })
    val parentMessageUi = chatShown.items.filter { !it.mine }.asReversed()
        .map { ParentMessageUi(it.id, it.body, null, it.sentAtMs, it.sentWhen) }
    val sosUi = SosUi(
        busy = sosBusy,
        failed = sosFailedId != null,
        stage = if (sosShowsStage) SosTexts.stageRes(sosViewNow!!.stage, sosSnapshot?.canNotify == true, sosAdvice) else null,
        advice = if (sosShowsStage) SosTexts.adviceRes(sosAdvice) else null,
        // « Appeler quelqu'un » s'ajoute quand rien n'est confirmé.
        showCallSomeone = sosFailedId != null || (sosConfirmed && sosAdvice != SosDelivery.Advice.NONE),
        noPhone = SosCard.noPhone(hasTelephony, dialFailed),
        // LOT 20 — compléments (après l'envoi seulement, jamais à la place du 112).
        extrasSosId = if (sosFailedId == null && !sosBusy) sosActive?.id else null,
        extrasServerKnows = sosSnapshot != null,
        // LOT 24 — appui répété : le même SOS continue, et l'enfant le lit.
        alreadySent = sosFailedId == null && SosRepeat.noticeVisible(sosRepeatShownAt, BootClock.elapsedMs()),
        alreadySentText = SosTexts.repeatRes(sosRepeatNotice ?: SosRealert.Notice.UNKNOWN),
    )

    val state = ChildUiState(
        profile = AgeProfile.fromWire(profile.ageProfile),
        supervisionVisible = supervisionVisible,
        childName = profile.displayName,
        reinforced = protections.isDeviceOwner,
        sos = sosUi,
        today = today.copy(arrivals = ExpectedArrival.upcoming(
            expectedArrivals, nowMs, loc?.geofenceAlertsEnabled == true && rules != null, rules?.policy,
        )),
        messages = parentMessageUi,
        chat = chatShown,
        highlightedMessageId = ParentMessages.highlightedId(parentMessageUi, nowMs),
        extraTime = if (today.limitMinutes != null) ExtraTimeUi(extraState, extraSending, extraFailed) else null,
        rules = rulesUi,
        shared = SharedUi(
            items = sharedItems,
            lastUploadAtMs = lastUploadAt,
            directNow = directNow,
            reportIntervalMin = reportIntervalMin,
            // Même condition que la collecte (CallLogCollector.isEnabledAndGranted).
            reportIncludesCalls = callsShared,
            week = week,
            nowMs = nowMs,
            safety = if (showSafety) {
                SafetyUi(
                    analysisEnabled = analysisEnabled,
                    listenerEnabled = listenerEnabled,
                    pauseActive = pauseActive,
                    busy = pauseButton.sending != null,
                    failure = when (pauseButton.failure(pauseActive)) {
                        SafetyPauseController.Action.PAUSE -> R.string.safety_pause_failed
                        SafetyPauseController.Action.RESUME -> R.string.safety_resume_failed
                        null -> null
                    },
                    // Visibilité mutuelle (K6) : SES propres signaux (catégorie, gravité, date).
                    signals = if (mutualVisibility) {
                        mySignals.take(20).map {
                            SignalUi(safetyCategoryLabelRes(it.category), safetySeverityLabelRes(it.severity), it.occurredAtIso.take(10))
                        }
                    } else emptyList(),
                )
            } else null,
        ),
        settings = SettingsUi(
            permissions = permissions,
            showRestrictedSettings = RestrictedSettings.shouldShow(
                installedFromFile = fromFile,
                usageGranted = usageGranted,
                overlayGranted = overlayGranted,
                adminGranted = adminGranted,
                notificationAccessNeeded = showSafety && analysisEnabled,
                notificationAccessGranted = listenerEnabled,
            ),
            calls = calls,
            // LOT 18 — version, et date de la dernière mise à jour automatique observée.
            versionName = AppUpdater.lastUpdatedAt(context)?.let { at ->
                context.getString(
                    R.string.app_version_updated_value, BuildConfig.VERSION_NAME,
                    java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT).format(java.util.Date(at)),
                )
            } ?: BuildConfig.VERSION_NAME,
            versionCode = BuildConfig.VERSION_CODE,
            buildTime = BuildConfig.BUILD_TIME.takeIf { it.isNotEmpty() },
            reinforcedStatus = protections,
            wakeStatus = wakeStatus,
        ),
        compliance = compliance.ui(AgeProfile.fromWire(profile.ageProfile), calls),
    )

    // --- Gestes de l'enfant -------------------------------------------------------
    /** Position du SOS (même chemin qu'avant le LOT 24). */
    suspend fun sendSosFix() {
        val fix = locationClient.sosFix(store.enrolledAt)
        if (fix != null) locationRepo.insertFix(fix.location, source = "sos", batteryLevel = null, capturedAtMs = fix.capturedAtMs)
    }

    /** Nouvel épisode SOS (identifiant généré ici, lié à l'échec éventuel). */
    suspend fun sendNewSos() {
        sosBusy = true; sosFailedId = null
        val attempted = UUID.randomUUID().toString()
        val ok = locationRepo.startSos(context, null, id = attempted)
        // Suivi de l'état vrai du SOS local (le précédent si celui-ci a été refusé).
        sosActive = store.localSos
        // L'échec reste lié au SOS TENTÉ, même si l'ancien est suivi de nouveau.
        sosFailedId = SosCard.failedAfterAttempt(ok, attempted)
        sosBusy = false
        if (ok) sendSosFix()
    }

    /**
     * LOT 24 — Après le renvoi RÉUSSI d'un SOS en cours (même identifiant) : s'il était clos
     * côté serveur sans que l'écran le sache, ou effacé de l'historique par un parent, un NOUVEAU
     * SOS part aussitôt ; sinon sa position.
     */
    suspend fun afterResend(id: String) {
        val read = runCatching { locationRepo.sosDeliveryState(id) }.getOrDefault(SosDelivery.Read.Error)
        if (SosRepeat.newAfterReuse(read)) {
            sosRepeatShownAt = null
            sendNewSos()
        } else {
            sendSosFix()
        }
    }

    val actions = object : ChildActions {
        override fun sos() {
            // L'état de l'alerte se lit sur l'accueil : on y revient tout de suite.
            tab = ChildTab.HOME
            compliance.close()
            if (sosBusy) return      // boutons SOS inactifs pendant l'envoi d'un NOUVEAU SOS
            // LOT 24 — appui pendant qu'un appui répété part encore : il est compté lui aussi
            // (jamais perdu), sans second renvoi ni second nouvel épisode.
            if (sosRepeatBusy) {
                val id = store.localSos?.id ?: return
                sosRepeatShownAt = BootClock.elapsedMs()
                scope.launch {
                    val r = runCatching { locationRepo.sosRepress(id) }.getOrDefault(SosRealert.Result.Unknown)
                    if (r is SosRealert.Result.Counted) sosRepeatNotice = SosRealert.notice(r, sosSnapshot?.canNotify)
                }
                return
            }
            // LOT 24 — SOS déjà lancé sur CET appareil : le MÊME SOS continue (renvoyé sous
            // son identifiant, sans attendre) ; jamais un deuxième épisode pour un appui répété.
            val local = store.localSos
            val nowElapsed = BootClock.elapsedMs()
            val decision = SosRepeat.decide(
                localId = local?.id,
                inWindow = local != null && SosWindow.isLive(
                    local.id, local.id, local.boot, BootClock.bootCount(context),
                    local.startedElapsedMs, nowElapsed, LocationCoordinator.MAX_SOS_LIVE_MS,
                ),
                knownResolved = local != null && sosActive?.id == local.id && sosView?.stage == SosDelivery.Stage.RESOLVED,
                failedId = sosFailedId,
                certainFailures = runCatching { sosFollow.failures(System.currentTimeMillis()).keys }.getOrDefault(emptySet()),
            )
            when (decision) {
                SosRepeat.Decision.New -> scope.launch { sendNewSos() }
                is SosRepeat.Decision.Retry -> scope.launch {
                    sosBusy = true; sosFailedId = null
                    val ok = locationRepo.resendSos(context, decision.id)
                    sosActive = store.localSos
                    sosFailedId = SosCard.failedAfterAttempt(ok, decision.id)
                    sosBusy = false
                    if (ok) afterResend(decision.id)
                }
                is SosRepeat.Decision.Reuse -> {
                    sosRepeatShownAt = nowElapsed
                    sosRepeatNotice = SosRealert.Notice.UNKNOWN
                    sosRepeatBusy = true
                    scope.launch {
                        try {
                            val ok = locationRepo.resendSos(context, decision.id)
                            if (ok) {
                                // L'appui est compté sur l'épisode ; le serveur alerte de nouveau
                                // les parents au plus une fois par 2 min (SosRealert, 0084).
                                when (val r = runCatching { locationRepo.sosRepress(decision.id) }.getOrDefault(SosRealert.Result.Unknown)) {
                                    SosRealert.Result.Resolved -> {
                                        // Clos côté serveur sans que l'écran le sache : NOUVEAU SOS, aussitôt.
                                        sosRepeatShownAt = null
                                        sosRepeatNotice = null
                                        sendNewSos()
                                    }
                                    is SosRealert.Result.Counted -> {
                                        sosRepeatNotice = SosRealert.notice(r, sosSnapshot?.canNotify)
                                        sendSosFix()
                                    }
                                    // Serveur sans la RPC, réseau : repli sur la lecture de l'état.
                                    SosRealert.Result.Unknown -> afterResend(decision.id)
                                }
                            } else {
                                // Renvoi impossible (réseau) : on ne prétend rien, l'échec est
                                // affiché avec les boutons d'appel ; le prochain appui le renvoie.
                                sosRepeatShownAt = null
                                sosFailedId = decision.id
                            }
                        } finally {
                            sosRepeatBusy = false
                        }
                    }
                }
            }
        }

        override fun dial(number: String?) {
            // Échec d'ouverture du composeur : l'explication se lit sur la carte SOS.
            if (!openDialer(context, number)) { dialFailed = true; tab = ChildTab.HOME }
        }

        override fun chooseApp(pkg: String) { TodayStatus.selected = pkg }

        override fun requestExtraTime() {
            if (extraSending) return
            scope.launch {
                extraSending = true; extraFailed = false
                val manager = SupervisionService.enforcement
                val ok = manager != null && withContext(Dispatchers.Default) {
                    runCatching { manager.requestGlobalExtraTime(messageClient) }.getOrDefault(false)
                }
                extraState = withContext(Dispatchers.Default) {
                    runCatching { manager?.globalExtraTimeState() }.getOrNull() ?: RequestState.NONE
                }
                extraFailed = !ok
                extraSending = false
            }
        }

        override fun openMessages() { tab = ChildTab.MESSAGES; compliance.close() }

        override fun olderMessages() {
            if (chat.loadingOlder || !chat.more) return
            chat = chat.copy(loadingOlder = true)
            scope.launch { readMessages(older = true) }
        }

        override fun sendMessage(text: String) = post(text, emptyList(), null)

        override fun sendMessageWithAttachments(text: String, files: List<MessageAttachments.PendingFile>) =
            post(text, files, null)

        override fun post(text: String, files: List<MessageAttachments.PendingFile>, replyTo: String?) {
            if (chat.sending || chat.changing || (replyTo != null && !chat.modern)) return
            val retryKey = listOf(replyTo, files.map { it.id }, text).toString()
            val id = unsentId?.takeIf { unsentKey == retryKey } ?: UUID.randomUUID().toString()
            unsentId = id
            unsentKey = retryKey
            actionErrorAtMs = 0L
            chat = chat.copy(sending = true, sendFailed = false, invalidReply = false, actionError = null)
            scope.launch {
                val result = runCatching { messageClient.postMessage(context, id, text, files, replyTo) }.getOrNull()
                if (result is SupabaseClient.Result.Ok) {
                    unsentId = null
                    unsentKey = null
                    chat = chat.copy(sending = false, sentText = text, sentCount = chat.sentCount + 1)
                    readMessages()
                    if (files.isNotEmpty()) runCatching { messageClient.purgeExpiredAttachments() }
                } else {
                    val code = (result as? SupabaseClient.Result.Error)?.code.orEmpty()
                    if (Conversation.isMissingColumnError(code)) legacy = true
                    chat = chat.copy(sending = false, sendFailed = true, modern = chat.modern && !legacy,
                        invalidReply = replyTo != null && "22023" in code)
                }
            }
        }

        override fun react(id: String, emoji: String?) = change(null, id, emoji)

        override fun hideMessages(target: HideMessages) = change(target, null, null)

        private fun change(target: HideMessages?, id: String?, emoji: String?) {
            if (!chat.modern || chat.changing || chat.sending) return
            actionErrorAtMs = 0L
            chat = chat.copy(changing = true, actionError = null)
            scope.launch {
                chatLock.withLock {
                    val result = runCatching {
                        if (target != null) messageClient.hide(target)
                        else messageClient.react(requireNotNull(id), emoji)
                    }.getOrNull()
                    if (result is SupabaseClient.GetResult.Ok &&
                        (target == null || result.body.trim().toIntOrNull() != null)) {
                        if (target != null) {
                            val removed = chat.items.filter(target::includes)
                            chat = chat.without(target)
                            if (removed.any { it.id == unsentId }) {
                                unsentId = null
                                unsentKey = null
                            }
                            cancelRemovedNotifications(removed)
                            MessageReader.stop()
                            withContext(Dispatchers.IO) { MessageAttachments.cleanupCaptureDir(context) }
                        } else {
                            chat = chat.copy(items = chat.items.map { m ->
                                if (m.id != id) m else m.copy(reactions = m.reactions.filterNot { it.mine } +
                                    listOfNotNull(emoji?.let { fr.controleparental.child.ui.model.ChatReaction(it, true) }))
                            })
                        }
                    } else {
                        val code = (result as? SupabaseClient.GetResult.Error)?.code.orEmpty()
                        val missingRpc = Conversation.isMissingRpcError(code)
                        if (missingRpc) {
                            missingChatRpc = true
                            legacy = true
                        }
                        actionErrorAtMs = BootClock.elapsedMs()
                        chat = chat.copy(modern = chat.modern && !legacy, actionError = when {
                            missingRpc -> R.string.chat_legacy
                            "42501" in code -> R.string.chat_forbidden
                            "22023" in code && target != null -> R.string.chat_bad_scope
                            "22023" in code -> R.string.chat_bad_reaction
                            target != null -> R.string.chat_hide_failed
                            else -> R.string.chat_react_failed
                        })
                    }
                    chat = chat.copy(changing = false)
                }
                readMessages()
            }
        }

        override fun openAttachment(attachment: fr.controleparental.child.data.MessageAttachments.AttachmentUi) {
            if (attachment.expired) return
            scope.launch {
                val url = runCatching { messageClient.signAttachmentUrl(attachment.storagePath) }.getOrNull() ?: return@launch
                runCatching {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            }
        }

        override fun permissionAction(kind: PermissionKind) {
            when (kind) {
                PermissionKind.USAGE -> runCatching { usageSettings.launch(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)) }
                PermissionKind.OVERLAY -> {
                    val intent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + context.packageName))
                    runCatching { overlaySettings.launch(intent) }
                }
                PermissionKind.DEVICE_ADMIN -> {
                    val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                        .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, ComponentName(context, AdminReceiver::class.java))
                        .putExtra(
                            DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                            context.getString(R.string.permission_device_admin_system_explanation),
                        )
                    runCatching { adminRequest.launch(intent) }
                }
                PermissionKind.BATTERY ->
                    if (bgRestricted) {
                        // « Restreinte » se retire dans les infos de l'application (Batterie).
                        openAppDetails()
                    } else {
                        // Écran système de confirmation ; repli sur la liste des apps si absent.
                        @SuppressLint("BatteryLife")
                        val direct = Intent(
                            Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + context.packageName),
                        )
                        runCatching { batteryRequest.launch(direct) }.onFailure {
                            runCatching { batteryRequest.launch(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
                        }
                    }
                PermissionKind.INSTALL_UPDATES -> {
                    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.packageName))
                    runCatching { installUpdatesSettings.launch(intent) }
                }
                PermissionKind.LOCATION -> finePermission.launch(
                    arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                )
                PermissionKind.BACKGROUND_LOCATION ->
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        bgPermission.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                    }
                PermissionKind.FILTER -> enableFilter()
                PermissionKind.CALL_LOG -> openPage(MyDataPage.CALLS)
            }
        }

        override fun openAppInfo() = openAppDetails()

        override fun openFilterScreen() {
            // LOT 13b : écran dédié (état réel, « Réactiver », sites bloqués, demandes d'accès).
            runCatching { context.startActivity(FilterActivity.intent(context, null)) }
        }

        override fun openNotificationAccess() {
            runCatching { listenerSettings.launch(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
        }

        // LOT 21 — tes droits.
        override fun openPage(page: MyDataPage) = compliance.open(page)
        override fun closePage() = compliance.close()
        override fun closePageToHome() { compliance.close(); tab = ChildTab.HOME }
        override fun changeAssent() = compliance.changeAssent()
        override fun keepAssent() = compliance.keepAssent()
        override fun answerAssent(granted: Boolean) {
            ComplianceTexts.docFor(AgeProfile.fromWire(profile.ageProfile))?.let { compliance.answer(granted, it) }
        }
        override fun reloadJournal() = compliance.reloadJournal()
        override fun loadMoreJournal() = compliance.loadMoreJournal()
        override fun submitDataRequest(kind: ComplianceModels.RequestKind, note: String?) = compliance.submit(kind, note)
        override fun cancelDataRequest(id: String) = compliance.cancel(id)

        override fun answerCalls(accept: Boolean) {
            compliance.answerCalls(accept)
            if (accept) allowCallLog()
        }

        override fun allowCallLog() {
            if (callLogBlocked) openAppDetails()
            else if (!callLogGranted) callLogPermission.launch(Manifest.permission.READ_CALL_LOG)
        }

        // Le sens est celui du bouton que l'enfant voit ; un appui pendant l'envoi ne relance rien.
        override fun toggleSafetyPause() {
            if (pauseActive) safetyPauses.resume() else safetyPauses.pause()
        }
    }

    ChildApp(
        state = state,
        actions = actions,
        tab = tab,
        onTab = { tab = it; compliance.close() },
        onSosCardVisible = { sosCardFraction = it },
        onHelpVisible = { visibleHelpId = it },
        topBanner = topBanner,
    )
}

/**
 * Ouvre le composeur (ACTION_DIAL : aucune permission, JAMAIS d'appel automatique).
 * false si rien n'a pu s'ouvrir (tablette sans téléphone, refus du fabricant…) : on le
 * DIT alors à l'enfant (aller voir un adulte) au lieu d'un bouton qui ne fait rien.
 */
private fun openDialer(context: Context, number: String?): Boolean {
    AttentionCoordinator.onDialerOpening()   // aucun message ne sonne ni ne recouvre le 112 (LOT 36)
    return DialerIntent.open(context, number)
}

/** Activité qui affiche cet écran (le contexte Compose peut l'envelopper). */
private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

/** Libellé traduit d'une catégorie de signal (wire enum app.safety_category). */
private fun safetyCategoryLabelRes(wire: String): Int = when (wire) {
    "harassment" -> R.string.safety_category_harassment
    "grooming" -> R.string.safety_category_grooming
    "sexual_content" -> R.string.safety_category_sexual_content
    "self_harm" -> R.string.safety_category_self_harm
    "drugs" -> R.string.safety_category_drugs
    else -> R.string.safety_category_other
}

/** Libellé traduit d'une gravité de signal (wire enum app.safety_severity). */
private fun safetySeverityLabelRes(wire: String): Int = when (wire) {
    "high" -> R.string.safety_severity_high
    "medium" -> R.string.safety_severity_medium
    else -> R.string.safety_severity_low
}

/**
 * Utilisation de la batterie « Restreinte » pour cette app (Android 9+) : Android
 * l'empêche alors de redémarrer en arrière-plan (supervision comprise).
 */
private fun isBackgroundRestricted(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
    return am.isBackgroundRestricted
}

/**
 * App installée depuis un FICHIER (navigateur, gestionnaire de fichiers) ? Android
 * 13+ peut alors griser certains réglages (« Paramètre restreint »,
 * docs/10-INSTALLATION.md §3). Une installation par `adb` ou par un store n'est pas
 * concernée.
 */
private fun installedFromFile(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
    val source = try {
        context.packageManager.getInstallSourceInfo(context.packageName).packageSource
    } catch (_: Exception) {
        return false
    }
    return source == PackageInstaller.PACKAGE_SOURCE_LOCAL_FILE ||
        source == PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE
}
