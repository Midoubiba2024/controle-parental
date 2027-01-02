package fr.controleparental.child.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import fr.controleparental.child.data.SupervisionStore
import kotlinx.coroutines.delay
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Density
import fr.controleparental.child.ui.theme.ChildStyle
import fr.controleparental.child.ui.theme.StylePreferences
import fr.controleparental.child.ui.tabs.StylePage
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import fr.controleparental.child.R
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.ShortVersionLine
import fr.controleparental.child.ui.components.SosHelpBanner
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.PermissionGroups
import fr.controleparental.child.ui.mydata.CompliancePage
import fr.controleparental.child.ui.mydata.MyDataPage
import fr.controleparental.child.ui.tabs.CoranHost
import fr.controleparental.child.ui.tabs.HomeTab
import fr.controleparental.child.ui.tabs.MessagesTab
import fr.controleparental.child.ui.tabs.RulesTab
import fr.controleparental.child.ui.tabs.SettingsTab
import fr.controleparental.child.ui.tabs.SharedTab
import fr.controleparental.child.ui.theme.ChildTheme
import fr.controleparental.child.ui.theme.Look
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import kotlinx.coroutines.launch

private data class TabSpec(val tab: ChildTab, val label: Int, val icon: ImageVector, val tag: String)

private val TABS = listOf(
    TabSpec(ChildTab.HOME, R.string.nav_home, ChildIcons.Home, "onglet-accueil"),
    TabSpec(ChildTab.MESSAGES, R.string.nav_messages, ChildIcons.Message, "onglet-messages"),
    TabSpec(ChildTab.CORAN, R.string.nav_coran, ChildIcons.Book, "onglet-coran"),
    // « Mes données » : le nom donné à cet écran par les notices légales et par l'application parent.
    TabSpec(ChildTab.SHARED, R.string.mydata_title, ChildIcons.Eye, "onglet-partage"),
    TabSpec(ChildTab.RULES, R.string.nav_rules, ChildIcons.Rules, "onglet-regles"),
)

/**
 * LOT 16 — Interface enfant en onglets (Accueil, Messages, Coran, Mes données, Mes règles),
 * SANS ÉTAT : tout vient de [state] et chaque geste passe par [actions].
 *
 * Invariant : le SOS et l'appel d'urgence (112) sont sur l'Accueil, UNE seule fois (demande du
 * parent du 25/12/2026 : la barre qui les répétait sur toutes les pages cachait le bonjour),
 * entiers à l'ouverture de cette page, jamais masqués ni recouverts. L'onglet « Accueil », à un
 * appui depuis partout, les ramène à l'écran, même quand l'accueil est défilé. L'écran de pause,
 * lui, garde son propre bouton 112. « Appareil » (autorisations) s'ouvre par la roue du haut de
 * l'écran, présente sur toutes les pages (un sixième onglet ne laisserait plus lire les libellés).
 * [coran] : contenu de l'onglet « Coran ». [topBanner] : bandeau « notifications coupées » (MainActivity).
 */
@Composable
fun ChildApp(
    state: ChildUiState,
    actions: ChildActions,
    tab: ChildTab,
    onTab: (ChildTab) -> Unit,
    /** Part de la carte d’état du SOS à l’écran (null = pas encore mesurée). */
    onSosCardVisible: (Float?) -> Unit,
    /** Identifiant du SOS dont le bandeau est entièrement visible, sinon null. */
    onHelpVisible: (String?) -> Unit = {},
    topBanner: @Composable () -> Unit = {},
    look: Look? = null,
    coran: @Composable (Boolean) -> Unit = { CoranHost(it) },
) {
    val context = LocalContext.current
    val prefs = remember(context) { StylePreferences(context) }
    var style by remember(prefs, look) { mutableStateOf(look?.let { ChildStyle(look = it) } ?: prefs.read()) }
    val ids by SupervisionStore.current.collectAsState()
    val scope = rememberCoroutineScope()
    val identity = remember(ids, look, prefs) {
        ids?.takeIf { look == null }?.let {
            FamilyIdentity(context.applicationContext, it) { color, avatar ->
                style = style.copy(look = color, avatar = avatar)
                prefs.save(style)
            }
        }
    }
    LaunchedEffect(identity, state.supervisionVisible, tab) {
        if (identity != null && state.supervisionVisible) {
            while (true) {
                identity.sync()
                delay(60_000)
            }
        }
    }
    val density = LocalDensity.current
    val scaled = remember(density, style.large) { Density(density.density, style.scale(density.fontScale)) }
    CompositionLocalProvider(LocalDensity provides scaled, LocalIdentity provides identity) {
        ChildTheme(darkTheme = ChildThemeColors.current.dark, look = style.look, young = state.profile.simpleHome) {
            ChildTabs(state, actions, tab, onTab, onSosCardVisible, onHelpVisible, topBanner, coran, style) {
                val color = it.look.takeIf { value -> value != style.look }
                val avatar = it.avatar?.takeIf { value -> value != style.avatar }
                if (identity != null && (color != null || avatar != null)) {
                    scope.launch { identity.sync(color, avatar) }
                } else {
                    style = it
                    prefs.save(style)
                }
            }
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun ChildTabs(
    state: ChildUiState,
    actions: ChildActions,
    tab: ChildTab,
    onTab: (ChildTab) -> Unit,
    onSosCardVisible: (Float?) -> Unit,
    onHelpVisible: (String?) -> Unit,
    topBanner: @Composable () -> Unit,
    coran: @Composable (Boolean) -> Unit,
    style: ChildStyle,
    onStyle: (ChildStyle) -> Unit,
) {
    val c = ChildThemeColors.current
    // Libellés des onglets : 14 sp, agrandis au plus de 20 % avec la taille du texte du
    // téléphone, comme la barre d'Android. À cinq onglets sur un petit téléphone, le plus long
    // libellé ne tient plus : ils rétrécissent ensemble, juste assez pour rester entiers.
    val density = LocalDensity.current
    val wantedSize = (14f * minOf(density.fontScale, 1.2f) / density.fontScale).sp
    val labelStyle = MaterialTheme.typography.labelSmall
    val labels = TABS.map { stringResource(it.label) }
    val measurer = rememberTextMeasurer()
    val screenWidth = LocalConfiguration.current.screenWidthDp.dp
    val labelSize = remember(labels, wantedSize, labelStyle, density, screenWidth) {
        // 8 dp séparent deux onglets ; un libellé peut en prendre 6.
        val room = with(density) { ((screenWidth - 8.dp * (TABS.size - 1)) / TABS.size + 6.dp).toPx() }
        val longest = labels.maxOf { measurer.measure(it, labelStyle.copy(fontSize = wantedSize), softWrap = false, maxLines = 1).size.width }
        if (longest > room) (wantedSize.value * room / longest).sp else wantedSize
    }
    val unread = state.chat.unread
    val unreadDescription = pluralStringResource(R.plurals.messages_badge_description, unread, unread)
    // Pastille sur la roue « Appareil » : nombre d'autorisations nécessaires à corriger.
    val toFix = PermissionGroups.of(state.settings.permissions).toFix.size
    val badgeDescription = pluralStringResource(R.plurals.settings_badge_description, toFix, toFix)
    var styleOrigin by rememberSaveable { mutableStateOf<ChildTab?>(null) }
    val deviceButton: @Composable () -> Unit = {
        DeviceButton(selected = tab == ChildTab.SETTINGS, toFix = toFix, badge = badgeDescription) {
            styleOrigin = null
            onTab(ChildTab.SETTINGS)
        }
    }
    val assentBadge = stringResource(R.string.rights_assent_none)
    // L’accueil s’ouvre toujours en haut, sur l’état du SOS ; un appui sur « Accueil » y ramène.
    val homeScroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    // Retour sur l'accueil seulement : tourner le téléphone garde la place (message du SOS en cours).
    var resumeReading by rememberSaveable { mutableStateOf(false) }
    var shownTab by rememberSaveable { mutableStateOf(tab) }
    LaunchedEffect(tab) {
        if (tab == shownTab) return@LaunchedEffect
        shownTab = tab
        if (tab != ChildTab.SETTINGS) styleOrigin = null
        if (tab != ChildTab.CORAN) resumeReading = false
        if (tab == ChildTab.HOME) homeScroll.scrollTo(0)
    }
    Scaffold(
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            Column {
                HorizontalDivider(color = c.border)
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    TABS.forEach { spec ->
                        NavigationBarItem(
                            selected = tab == spec.tab,
                            onClick = {
                                if (spec.tab == ChildTab.HOME) scope.launch { homeScroll.scrollTo(0) }
                                onTab(spec.tab)
                            },
                            icon = {
                                if (spec.tab == ChildTab.SHARED && state.compliance.badge) {
                                    // LOT 21 — réponse attendue à l'écran d'accord.
                                    BadgedBox(badge = { Badge(Modifier.semantics { contentDescription = assentBadge }) }) {
                                        Icon(spec.icon, contentDescription = null)
                                    }
                                } else if (spec.tab == ChildTab.MESSAGES && unread > 0) {
                                    BadgedBox(
                                        badge = {
                                            Badge(Modifier.semantics { contentDescription = unreadDescription }) { Text(unread.toString()) }
                                        },
                                    ) { Icon(spec.icon, contentDescription = null) }
                                } else {
                                    Icon(spec.icon, contentDescription = null)
                                }
                            },
                            label = {
                                Text(
                                    stringResource(spec.label),
                                    style = labelStyle.copy(fontSize = labelSize),
                                    maxLines = 1,
                                    softWrap = false,
                                    overflow = TextOverflow.Visible,
                                )
                            },
                            modifier = Modifier.testTag(spec.tag),
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = MaterialTheme.colorScheme.primary,
                                selectedTextColor = MaterialTheme.colorScheme.primary,
                                indicatorColor = c.brandSoft,
                                unselectedIconColor = c.inkSecondary,
                                unselectedTextColor = c.inkSecondary,
                            ),
                        )
                    }
                }
            }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            // Un seul nœud, conservé quand l’enfant change d’onglet ou fait défiler la page.
            if (state.sos.helpComing) key(state.sos.extrasSosId) {
                SosHelpBanner(state.sos.extrasSosId, onHelpVisible)
            }
            // LOT 21 — page ouverte depuis « Mes données » (accord, journal, demandes).
            val page = state.compliance.page
            // Hors de l'accueil (ou page ouverte) : le numéro de version et la roue « Appareil ».
            if (tab != ChildTab.HOME || page != MyDataPage.NONE) {
                topBanner()
                Row(
                    Modifier.readableWidth().padding(start = ScreenPadding, end = 12.dp, top = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.weight(1f)) { ShortVersionLine(state.settings.versionCode) }
                    deviceButton()
                }
            }
            Box(Modifier.weight(1f)) {
                if (page != MyDataPage.NONE) CompliancePage(state.compliance, actions) else when (tab) {
                    ChildTab.HOME -> HomeTab(
                        state, actions, homeScroll, onSosCardVisible, deviceButton, topBanner,
                        avatar = style.image(c.young),
                        onStyle = {
                            styleOrigin = ChildTab.HOME
                            onTab(ChildTab.SETTINGS)
                        },
                        onOpenShared = { onTab(ChildTab.SHARED) },
                        onOpenCoran = {
                            resumeReading = true
                            onTab(ChildTab.CORAN)
                        },
                    )
                    ChildTab.MESSAGES -> MessagesTab(state.chat, actions)
                    ChildTab.CORAN -> coran(resumeReading)
                    ChildTab.RULES -> RulesTab(state.rules, actions)
                    ChildTab.SHARED -> SharedTab(state.shared, actions, state.compliance, onOpenDevice = { onTab(ChildTab.SETTINGS) })
                    ChildTab.SETTINGS -> if (styleOrigin != null) {
                        StylePage(style, onStyle) {
                            val origin = styleOrigin
                            styleOrigin = null
                            if (origin == ChildTab.HOME) onTab(ChildTab.HOME)
                        }
                    } else {
                        SettingsTab(state.settings, state.reinforced, actions, style.large) { styleOrigin = ChildTab.SETTINGS }
                    }
                }
            }
        }
    }
}

/** Roue « Appareil », en haut de chaque page : même place, même pastille que l'ancien onglet. */
@Composable
private fun DeviceButton(selected: Boolean, toFix: Int, badge: String, onClick: () -> Unit) {
    val c = ChildThemeColors.current
    val name = stringResource(R.string.nav_settings)
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(if (selected) c.brandSoft else Color.Transparent)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = name
                this.selected = selected
                if (toFix > 0) stateDescription = badge
            }
            .testTag("onglet-reglages"),
        contentAlignment = Alignment.Center,
    ) {
        BadgedBox(badge = { if (toFix > 0) Badge(Modifier.clearAndSetSemantics {}) { Text(toFix.toString()) } }) {
            Icon(ChildIcons.Settings, contentDescription = null, tint = if (selected) MaterialTheme.colorScheme.primary else c.inkSecondary)
        }
    }
}
