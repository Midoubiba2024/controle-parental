package fr.controleparental.child.ui

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.provider.Settings
import android.text.format.DateUtils
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.filter.BrowseRequestPolicy
import fr.controleparental.child.filter.DnsFilterEngine
import fr.controleparental.child.filter.FilterCache
import fr.controleparental.child.filter.FilterClient
import fr.controleparental.child.filter.FilterConfig
import fr.controleparental.child.filter.FilterDisclosure
import fr.controleparental.child.filter.FilterNotifications
import fr.controleparental.child.filter.FilterPolicyData
import fr.controleparental.child.filter.FilterReason
import fr.controleparental.child.filter.FilterRuntime
import fr.controleparental.child.filter.FilterState
import fr.controleparental.child.filter.LocalDnsVpnService
import fr.controleparental.child.filter.PrivateDnsProbe
import fr.controleparental.child.filter.RecentBlocks
import fr.controleparental.child.ui.components.readableWidth
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * LOT 13b — Écran de filtrage de l'enfant. Dit la vérité sur ce que fait le
 * filtre en ce moment, et rien de plus : état, réglages choisis par les parents,
 * ce que les parents voient (calculé d'après la politique effective,
 * FilterDisclosure), derniers sites bloqués, demandes d'accès. Rien n'est caché.
 */
@Composable
fun FilterScreen(store: SupervisionStore, deviceId: String, reactivateSignal: Int, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val cache = remember { runCatching { FilterCache(context) }.getOrNull() }
    val client = remember { FilterClient(store) }

    var config by remember { mutableStateOf<FilterConfig?>(runCatching { cache?.let { client.fromCache(it) } }.getOrNull()) }
    var running by remember { mutableStateOf(LocalDnsVpnService.isRunning) }
    val liveBypass by FilterRuntime.bypass.collectAsState()
    var probedBypass by remember { mutableStateOf(runCatching { PrivateDnsProbe.detect(context) }.getOrNull()) }
    var suspended by remember { mutableStateOf(runCatching { cache?.suspendedPrivateDns == true }.getOrDefault(false)) }
    var reason by remember { mutableStateOf<FilterReason?>(null) }
    var otherVpn by remember { mutableStateOf(false) }
    // LOT 23 : filtrage suspendu faute d'amont (le service réessaie seul).
    var suspendedUpstream by remember { mutableStateOf(LocalDnsVpnService.suspendedForUpstream) }
    var desired by remember { mutableStateOf(runCatching { store.filterDesired }.getOrDefault(false)) }
    val blocksVersion by FilterRuntime.blocksVersion.collectAsState()
    var statuses by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var requestError by remember { mutableStateOf<BrowseRequestPolicy.Result?>(null) }

    // L'état affiché suit l'état RÉEL du tunnel (relu toutes les 2 s tant que l'écran est ouvert).
    LaunchedEffect(Unit) {
        runCatching { cache?.let { FilterRuntime.attach(deviceId, it) } }
        // L'enfant voit maintenant la liste : la notification « sites bloqués » est lue.
        FilterRuntime.markBlocksSeen()
        FilterNotifications.clearBlocked(context)
        while (true) {
            reason = runCatching { cache?.loadReports(deviceId)?.reason }.getOrNull()
            running = LocalDnsVpnService.isRunning
            suspendedUpstream = LocalDnsVpnService.suspendedForUpstream
            probedBypass = runCatching { PrivateDnsProbe.detect(context) }.getOrNull()
            suspended = runCatching { cache?.suspendedPrivateDns == true }.getOrDefault(false)
            desired = runCatching { store.filterDesired }.getOrDefault(false)
            // Un autre VPN n'est cherché que si le filtrage est voulu (sinon rien à dire).
            // LOT 23 : « notre » VPN peut exister sans « tourner » (boucle en cours de
            // reconstruction) : seul un service de filtrage ARRÊTÉ laisse place à un autre VPN.
            otherVpn = !LocalDnsVpnService.isActive && desired && PrivateDnsProbe.otherVpnActive(context)
            delay(2_000)
        }
    }
    // Réglages et état des demandes : relus auprès du serveur à l'ouverture.
    LaunchedEffect(Unit) {
        runCatching { cache?.let { client.syncAndCache(it) } }.getOrNull()?.let { config = it }
        runCatching { client.browseRequestStatuses() }.getOrNull()?.let { statuses = it }
    }

    val consent = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        if (res.resultCode == Activity.RESULT_OK) LocalDnsVpnService.start(context)
    }
    fun enableFilter() {
        // Android demande lui-même l'accord (fenêtre système) s'il ne l'a plus, ou si
        // un autre VPN est actif (l'accepter arrête l'autre VPN : c'est le choix de l'enfant).
        val intent = runCatching { VpnService.prepare(context) }.getOrNull()
        if (intent != null) consent.launch(intent) else LocalDnsVpnService.start(context)
    }
    // Arrivée par le bouton « Réactiver » d'une notification.
    LaunchedEffect(reactivateSignal) {
        if (reactivateSignal > 0 && !LocalDnsVpnService.isRunning) enableFilter()
    }

    val policy = config?.policy
    val p = policy ?: FilterPolicyData.SAFE_DEFAULT
    val bypass = liveBypass ?: probedBypass
    val state = FilterState.of(
        running, paused = !p.enabled, bypass = bypass, suspendedForPrivateDns = suspended,
        otherVpn = otherVpn, desired = desired, suspendedForUpstream = suspendedUpstream,
    )
    // Moteur local (réglages fraîchement synchronisés) : une demande acceptée dont le
    // site reste bloqué par une autre règle ne doit pas être annoncée « ouverte ».
    val localEngine = remember(config) { config?.let { DnsFilterEngine(it) } }

    Column(
        Modifier
            .fillMaxWidth()
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .readableWidth()
            .padding(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(R.string.filter_screen_title),
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            TextButton(onClick = onBack) { Text(stringResource(R.string.filter_screen_back)) }
        }
        Spacer(Modifier.height(12.dp))

        // --- État ------------------------------------------------------------
        val (title, text) = when (state) {
            FilterState.PAUSED -> R.string.filter_state_parent_off_title to R.string.filter_state_parent_off_text
            FilterState.ACTIVE -> R.string.filter_state_active_title to
                (if (p.whitelistOnly) R.string.filter_state_active_whitelist_text else R.string.filter_state_active_text)
            FilterState.BYPASSED -> R.string.filter_state_bypassed_title to R.string.filter_bypassed_text
            FilterState.SUSPENDED_PRIVATE_DNS -> R.string.filter_state_suspended_title to R.string.filter_suspended_text
            FilterState.SUSPENDED_UPSTREAM -> R.string.filter_state_suspended_upstream_title to
                (if (reason == FilterReason.LOOP) R.string.filter_loop_text else R.string.filter_suspended_upstream_text)
            FilterState.OTHER_VPN -> R.string.filter_state_other_vpn_title to R.string.filter_state_other_vpn_text
            FilterState.OFF -> R.string.filter_state_off_title to R.string.filter_state_off_text
        }
        val alert = state != FilterState.ACTIVE && state != FilterState.PAUSED
        Card(
            Modifier.fillMaxWidth(),
            shape = CharteCardShape,
            colors = if (alert) CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)
            else charteCardColors(),
            border = if (alert) null else charteCardBorder(),
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    stringResource(title),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
                Spacer(Modifier.height(6.dp))
                if (state == FilterState.OFF && desired) {
                    val known = reason?.takeIf { it in listOf(FilterReason.REVOKED, FilterReason.RESTART, FilterReason.UPDATE) }
                    Text(stringResource((known ?: FilterReason.UNKNOWN).label))
                }
                Text(stringResource(text), style = MaterialTheme.typography.bodyMedium)
                if (state == FilterState.BYPASSED || state == FilterState.SUSPENDED_PRIVATE_DNS) {
                    bypass?.host?.let {
                        Spacer(Modifier.height(6.dp))
                        Text(stringResource(R.string.filter_bypassed_host, it), style = MaterialTheme.typography.bodySmall)
                    }
                    Spacer(Modifier.height(10.dp))
                    Button(onClick = {
                        runCatching { context.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS)) }
                            .onFailure { runCatching { context.startActivity(Intent(Settings.ACTION_SETTINGS)) } }
                    }) { Text(stringResource(R.string.filter_bypassed_open_settings)) }
                }
                if (state == FilterState.OFF || state == FilterState.OTHER_VPN) {
                    val wasRevoked = runCatching { cache?.revoked == true }.getOrDefault(false)
                    Spacer(Modifier.height(10.dp))
                    Button(onClick = { enableFilter() }) {
                        Text(stringResource(if (wasRevoked || state == FilterState.OTHER_VPN) R.string.filter_reactivate_action else R.string.permission_filter_action))
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(stringResource(R.string.filter_state_off_consent), style = MaterialTheme.typography.bodySmall)
                }
            }
        }

        // --- Ce que fait le filtre ---------------------------------------------
        Spacer(Modifier.height(12.dp))
        Card(Modifier.fillMaxWidth(), shape = CharteCardShape, colors = charteCardColors(), border = charteCardBorder()) {
            Column(Modifier.padding(16.dp)) {
                Text(stringResource(R.string.filter_rules_title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
                Spacer(Modifier.height(6.dp))
                val lines = ArrayList<String>()
                lines.add(stringResource(R.string.permission_filter_explanation))
                if (p.enabled) {
                    val categories = FilterDisclosure.effectiveBlockedCategories(p)
                    if (p.whitelistOnly) {
                        lines.add(stringResource(R.string.permission_filter_whitelist))
                    } else if (categories > 0) {
                        lines.add(
                            context.resources.getQuantityString(R.plurals.permission_filter_blocked_categories, categories, categories),
                        )
                    }
                    if (p.safeSearch) lines.add(stringResource(R.string.filter_rules_safe_search))
                    if (p.youtubeRestriction == "strict") lines.add(stringResource(R.string.filter_rules_youtube_strict))
                    if (p.youtubeRestriction == "moderate") lines.add(stringResource(R.string.filter_rules_youtube_moderate))
                }
                Bullets(lines)
            }
        }

        // --- Ce que voient tes parents (d'après ce que le téléphone envoie vraiment) --
        Spacer(Modifier.height(12.dp))
        Card(Modifier.fillMaxWidth(), shape = CharteCardShape, colors = charteCardColors(), border = charteCardBorder()) {
            Column(Modifier.padding(16.dp)) {
                Text(stringResource(R.string.filter_see_title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
                Spacer(Modifier.height(6.dp))
                if (policy == null) {
                    Text(stringResource(R.string.filter_see_prudent), style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(4.dp))
                }
                val seen = FilterDisclosure.parentsSee(policy).map { s ->
                    stringResource(
                        when (s) {
                            FilterDisclosure.Seen.BLOCKED_SITES -> R.string.filter_see_blocked
                            FilterDisclosure.Seen.SEARCH_ENGINES -> R.string.filter_see_search
                            FilterDisclosure.Seen.YOUTUBE -> R.string.filter_see_youtube
                            FilterDisclosure.Seen.ALL_SITES -> R.string.shared_filter_log_allowed
                            FilterDisclosure.Seen.FILTER_STATE -> R.string.filter_see_state
                        },
                    )
                }
                Bullets(seen + stringResource(R.string.filter_see_never))
            }
        }

        // --- Sites bloqués et demandes d'accès (seulement si les parents le permettent) --
        Spacer(Modifier.height(12.dp))
        Card(Modifier.fillMaxWidth(), shape = CharteCardShape, colors = charteCardColors(), border = charteCardBorder()) {
            Column(Modifier.padding(16.dp)) {
                Text(stringResource(R.string.filter_blocked_list_title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
                Spacer(Modifier.height(6.dp))
                if (!p.askToBrowse) {
                    Text(stringResource(R.string.filter_requests_disabled), style = MaterialTheme.typography.bodySmall)
                } else {
                    val blocks = remember(blocksVersion) { FilterRuntime.recentBlocks.list() }
                    if (blocks.isEmpty()) {
                        Text(stringResource(R.string.filter_blocked_list_empty), style = MaterialTheme.typography.bodySmall)
                    } else {
                        Text(stringResource(R.string.filter_blocked_list_hint), style = MaterialTheme.typography.bodySmall)
                        val capReached = BrowseRequestPolicy.capReached(statuses)
                        val message = when {
                            requestError == BrowseRequestPolicy.Result.TOO_MANY || capReached -> R.string.filter_request_too_many
                            requestError == BrowseRequestPolicy.Result.REJECTED -> R.string.filter_request_rejected
                            requestError == BrowseRequestPolicy.Result.NETWORK -> R.string.filter_request_failed
                            else -> null
                        }
                        if (message != null) {
                            Spacer(Modifier.height(6.dp))
                            Text(
                                stringResource(message),
                                color = MaterialTheme.colorScheme.error,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                            )
                        }
                        for (b in blocks) {
                            Spacer(Modifier.height(8.dp))
                            HorizontalDivider()
                            Spacer(Modifier.height(8.dp))
                            val stillBlocked = localEngine?.decide(b.site) is DnsFilterEngine.Decision.Block
                            BlockedSiteRow(
                                block = b,
                                status = statuses[b.site],
                                stillBlocked = stillBlocked,
                                canRequest = !capReached,
                                onRequest = {
                                    requestError = null
                                    scope.launch {
                                        val res = runCatching { client.createBrowseRequest(b.site, null) }
                                            .getOrDefault(BrowseRequestPolicy.Result.NETWORK)
                                        when (res) {
                                            BrowseRequestPolicy.Result.SENT -> statuses = statuses + (b.site to "pending")
                                            // Le parent vient de désactiver les demandes : on relit ses
                                            // réglages, la carte dit alors que les demandes sont désactivées.
                                            BrowseRequestPolicy.Result.FORBIDDEN ->
                                                runCatching { cache?.let { client.syncAndCache(it) } }.getOrNull()?.let { config = it }
                                            else -> requestError = res
                                        }
                                    }
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Bullets(lines: List<String>) {
    for (line in lines) {
        Text("• $line", style = MaterialTheme.typography.bodySmall)
        Spacer(Modifier.height(4.dp))
    }
}

@Composable
private fun BlockedSiteRow(
    block: RecentBlocks.Entry, status: String?, stillBlocked: Boolean, canRequest: Boolean, onRequest: () -> Unit,
) {
    Column(Modifier.fillMaxWidth()) {
        Text(block.site, style = MaterialTheme.typography.titleSmall)
        val reason = when (block.reason) {
            "CATEGORY" -> stringResource(R.string.filter_block_reason_category, stringResource(categoryLabel(block.category)))
            "WHITELIST_ONLY" -> stringResource(R.string.filter_block_reason_whitelist)
            else -> stringResource(R.string.filter_block_reason_blacklist)
        }
        val ago = DateUtils.getRelativeTimeSpanString(block.atMs, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()
        Text("$reason · $ago", style = MaterialTheme.typography.bodySmall)
        Spacer(Modifier.height(6.dp))
        when (status) {
            "pending" -> Text(stringResource(R.string.filter_request_pending), style = MaterialTheme.typography.bodySmall)
            "approved" -> Text(
                stringResource(if (stillBlocked) R.string.filter_request_approved_still_blocked else R.string.filter_request_approved),
                style = MaterialTheme.typography.bodySmall,
            )
            "denied" -> Text(stringResource(R.string.filter_request_denied), style = MaterialTheme.typography.bodySmall)
            else -> OutlinedButton(onClick = onRequest, enabled = canRequest) { Text(stringResource(R.string.filter_request_action)) }
        }
    }
}

@StringRes
private fun categoryLabel(category: String?): Int = when (category) {
    "adult" -> R.string.filter_category_adult
    "violence" -> R.string.filter_category_violence
    "gambling" -> R.string.filter_category_gambling
    "drugs" -> R.string.filter_category_drugs
    "weapons" -> R.string.filter_category_weapons
    "hate" -> R.string.filter_category_hate
    "dating" -> R.string.filter_category_dating
    "social" -> R.string.filter_category_social
    "ai_assistants" -> R.string.filter_category_ai
    "piracy" -> R.string.filter_category_piracy
    else -> R.string.filter_category_other
}

/** LOT 16 — cartes à la charte (fond carte, bordure fine, coins de 22 dp). */
private val CharteCardShape = RoundedCornerShape(22.dp)

@Composable
private fun charteCardColors() = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)

@Composable
private fun charteCardBorder() = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
