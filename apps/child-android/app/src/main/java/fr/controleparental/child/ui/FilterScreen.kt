package fr.controleparental.child.ui

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.provider.Settings
import android.text.format.DateUtils
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import fr.controleparental.child.filter.FilterCache
import fr.controleparental.child.filter.FilterClient
import fr.controleparental.child.filter.FilterConfig
import fr.controleparental.child.filter.FilterRuntime
import fr.controleparental.child.filter.FilterState
import fr.controleparental.child.filter.LocalDnsVpnService
import fr.controleparental.child.filter.PrivateDnsProbe
import fr.controleparental.child.filter.RecentBlocks
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * LOT 13b — Écran de filtrage de l'enfant. Dit la vérité sur ce que fait le
 * filtre en ce moment, et rien de plus : état, réglages choisis par les parents,
 * derniers sites bloqués, demandes d'accès. Rien n'est caché.
 */
@Composable
fun FilterScreen(store: SupervisionStore, deviceId: String, reactivateSignal: Int, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val cache = remember { FilterCache(context) }
    val client = remember { FilterClient(store) }

    var config by remember { mutableStateOf<FilterConfig?>(client.fromCache(cache)) }
    var running by remember { mutableStateOf(LocalDnsVpnService.isRunning) }
    val liveBypass by FilterRuntime.bypass.collectAsState()
    var probedBypass by remember { mutableStateOf(runCatching { PrivateDnsProbe.detect(context) }.getOrNull()) }
    val blocksVersion by FilterRuntime.blocksVersion.collectAsState()
    var statuses by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var requestError by remember { mutableStateOf(false) }

    // L'état affiché suit l'état RÉEL du tunnel (relu chaque seconde tant que l'écran est ouvert).
    LaunchedEffect(Unit) {
        FilterRuntime.attach(deviceId, cache)
        while (true) {
            running = LocalDnsVpnService.isRunning
            probedBypass = runCatching { PrivateDnsProbe.detect(context) }.getOrNull()
            delay(1_000)
        }
    }
    // Réglages et état des demandes : relus auprès du serveur à l'ouverture.
    LaunchedEffect(Unit) {
        runCatching { client.syncAndCache(cache) }.getOrNull()?.let { config = it }
        runCatching { client.browseRequestStatuses() }.getOrNull()?.let { statuses = it }
    }

    val consent = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        if (res.resultCode == Activity.RESULT_OK) LocalDnsVpnService.start(context)
    }
    fun enableFilter() {
        // Android demande lui-même l'accord (fenêtre système) s'il ne l'a plus.
        val intent = runCatching { VpnService.prepare(context) }.getOrNull()
        if (intent != null) consent.launch(intent) else LocalDnsVpnService.start(context)
    }
    // Arrivée par le bouton « Réactiver » d'une notification.
    LaunchedEffect(reactivateSignal) {
        if (reactivateSignal > 0 && !LocalDnsVpnService.isRunning) enableFilter()
    }

    val policy = config?.policy
    val bypass = liveBypass ?: probedBypass
    val state = FilterState.of(running, bypass)
    val parentDisabled = policy?.enabled == false
    val wasRevoked = remember(running) { runCatching { cache.revoked }.getOrDefault(false) }

    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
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
        val (title, text) = when {
            parentDisabled -> R.string.filter_state_parent_off_title to R.string.filter_state_parent_off_text
            state == FilterState.ACTIVE -> R.string.filter_state_active_title to R.string.filter_state_active_text
            state == FilterState.BYPASSED -> R.string.filter_state_bypassed_title to R.string.filter_bypassed_text
            else -> R.string.filter_state_off_title to R.string.filter_state_off_text
        }
        val alert = !parentDisabled && state != FilterState.ACTIVE
        Card(
            Modifier.fillMaxWidth(),
            colors = if (alert) CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)
            else CardDefaults.cardColors(),
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(
                    stringResource(title),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
                Spacer(Modifier.height(6.dp))
                Text(stringResource(text), style = MaterialTheme.typography.bodyMedium)
                if (!parentDisabled && state == FilterState.BYPASSED) {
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
                if (state == FilterState.OFF) {
                    Spacer(Modifier.height(10.dp))
                    Button(onClick = { enableFilter() }) {
                        Text(stringResource(if (wasRevoked) R.string.filter_reactivate_action else R.string.permission_filter_action))
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(stringResource(R.string.filter_state_off_consent), style = MaterialTheme.typography.bodySmall)
                }
            }
        }

        // --- Ce que fait le filtre ---------------------------------------------
        Spacer(Modifier.height(12.dp))
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                Text(stringResource(R.string.filter_rules_title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
                Spacer(Modifier.height(6.dp))
                val lines = ArrayList<String>()
                lines.add(stringResource(R.string.permission_filter_explanation))
                if (policy != null && policy.enabled) {
                    if (policy.whitelistOnly) {
                        lines.add(stringResource(R.string.permission_filter_whitelist))
                    } else if (policy.blockedCategories.isNotEmpty()) {
                        lines.add(
                            context.resources.getQuantityString(
                                R.plurals.permission_filter_blocked_categories,
                                policy.blockedCategories.size, policy.blockedCategories.size,
                            ),
                        )
                    }
                    if (policy.safeSearch) lines.add(stringResource(R.string.filter_rules_safe_search))
                    if (policy.youtubeRestriction == "strict") lines.add(stringResource(R.string.filter_rules_youtube_strict))
                    if (policy.youtubeRestriction == "moderate") lines.add(stringResource(R.string.filter_rules_youtube_moderate))
                }
                lines.add(stringResource(R.string.filter_rules_parents_see))
                for (line in lines) {
                    Text("• $line", style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(4.dp))
                }
            }
        }

        // --- Sites bloqués et demandes d'accès (seulement si les parents le permettent) --
        Spacer(Modifier.height(12.dp))
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                Text(stringResource(R.string.filter_blocked_list_title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
                Spacer(Modifier.height(6.dp))
                if (policy?.askToBrowse != true) {
                    Text(stringResource(R.string.filter_requests_disabled), style = MaterialTheme.typography.bodySmall)
                } else {
                    val blocks = remember(blocksVersion) { FilterRuntime.recentBlocks.list() }
                    if (blocks.isEmpty()) {
                        Text(stringResource(R.string.filter_blocked_list_empty), style = MaterialTheme.typography.bodySmall)
                    } else {
                        Text(stringResource(R.string.filter_blocked_list_hint), style = MaterialTheme.typography.bodySmall)
                        if (requestError) {
                            Spacer(Modifier.height(6.dp))
                            Text(
                                stringResource(R.string.filter_request_failed),
                                color = MaterialTheme.colorScheme.error,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                            )
                        }
                        for (b in blocks) {
                            Spacer(Modifier.height(8.dp))
                            HorizontalDivider()
                            Spacer(Modifier.height(8.dp))
                            BlockedSiteRow(
                                block = b,
                                status = statuses[b.site],
                                onRequest = {
                                    requestError = false
                                    scope.launch {
                                        val ok = runCatching { client.createBrowseRequest(b.site, null) }.getOrDefault(false)
                                        if (ok) statuses = statuses + (b.site to "pending") else requestError = true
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
private fun BlockedSiteRow(block: RecentBlocks.Entry, status: String?, onRequest: () -> Unit) {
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
            "approved" -> Text(stringResource(R.string.filter_request_approved), style = MaterialTheme.typography.bodySmall)
            "denied" -> Text(stringResource(R.string.filter_request_denied), style = MaterialTheme.typography.bodySmall)
            else -> OutlinedButton(onClick = onRequest) { Text(stringResource(R.string.filter_request_action)) }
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
    "piracy" -> R.string.filter_category_piracy
    else -> R.string.filter_category_other
}
