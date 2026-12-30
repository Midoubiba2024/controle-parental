package fr.controleparental.child.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextOverflow
import fr.controleparental.child.R
import fr.controleparental.child.ui.tabs.MessagesTab
import androidx.compose.runtime.remember
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.platform.LocalConfiguration
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.ShortVersionLine
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.model.PermissionGroups
import fr.controleparental.child.ui.tabs.HomeTab
import fr.controleparental.child.ui.tabs.RulesTab
import fr.controleparental.child.ui.tabs.SettingsTab
import fr.controleparental.child.ui.tabs.SharedTab
import fr.controleparental.child.ui.tabs.YoungHomeTab
import fr.controleparental.child.ui.mydata.CompliancePage
import fr.controleparental.child.ui.mydata.MyDataPage
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors
import kotlinx.coroutines.launch

private data class TabSpec(val tab: ChildTab, val label: Int, val icon: ImageVector, val tag: String)

private val TABS = listOf(
    TabSpec(ChildTab.HOME, R.string.nav_home, ChildIcons.Home, "onglet-accueil"),
    TabSpec(ChildTab.MESSAGES, R.string.nav_messages, ChildIcons.Message, "onglet-messages"),
    TabSpec(ChildTab.RULES, R.string.nav_rules, ChildIcons.Rules, "onglet-regles"),
    // « Mes données » : le nom donné à cet écran par les notices légales et par l'application parent.
    TabSpec(ChildTab.SHARED, R.string.mydata_title, ChildIcons.Eye, "onglet-partage"),
    TabSpec(ChildTab.SETTINGS, R.string.nav_settings, ChildIcons.Smartphone, "onglet-reglages"),
)

/**
 * LOT 16 — Interface enfant en onglets (Accueil, Messages, Mes règles, Mes données, Réglages),
 * SANS ÉTAT : tout vient de [state] et chaque geste passe par [actions].
 *
 * Invariant : le SOS et l'appel d'urgence (112) sont sur l'Accueil, UNE seule fois (demande du
 * parent du 25/12/2026 : la barre qui les répétait sur toutes les pages cachait le bonjour),
 * entiers à l'ouverture de cette page, jamais masqués ni recouverts. L'onglet « Accueil », à un
 * appui depuis partout, les ramène à l'écran, même quand l'accueil est défilé. L'écran de pause,
 * lui, garde son propre bouton 112. [topBanner] : bandeau « notifications coupées » (MainActivity).
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ChildApp(
    state: ChildUiState,
    actions: ChildActions,
    tab: ChildTab,
    onTab: (ChildTab) -> Unit,
    /** Part du bloc SOS de l'accueil à l'écran (null = pas encore mesurée). */
    onSosCardVisible: (Float?) -> Unit,
    topBanner: @Composable () -> Unit = {},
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
    // Pastille sur « Réglages » : nombre d'autorisations nécessaires à corriger.
    val toFix = PermissionGroups.of(state.settings.permissions).toFix.size
    val badgeDescription = pluralStringResource(R.plurals.settings_badge_description, toFix, toFix)
    val assentBadge = stringResource(R.string.rights_assent_none)
    // L'accueil s'ouvre toujours en haut, sur le SOS ; un appui sur « Accueil » y ramène.
    val homeScroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    // Retour sur l'accueil seulement : tourner le téléphone garde la place (message du SOS en cours).
    var shownTab by rememberSaveable { mutableStateOf(tab) }
    LaunchedEffect(tab) {
        if (tab == shownTab) return@LaunchedEffect
        shownTab = tab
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
                                } else if (spec.tab == ChildTab.SETTINGS && toFix > 0) {
                                    BadgedBox(
                                        badge = {
                                            Badge(Modifier.semantics { contentDescription = badgeDescription }) { Text(toFix.toString()) }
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
            topBanner()
            // LOT 21 — page ouverte depuis « Mes données » (accord, journal, demandes).
            val page = state.compliance.page
            // Hors de l'accueil (ou page ouverte) : seul le numéro de version reste en haut.
            if (tab != ChildTab.HOME || page != MyDataPage.NONE) {
                ShortVersionLine(state.settings.versionCode, Modifier.readableWidth().padding(start = ScreenPadding, end = ScreenPadding, top = 12.dp))
            }
            Box(Modifier.weight(1f)) {
                if (page != MyDataPage.NONE) CompliancePage(state.compliance, actions) else when (tab) {
                    ChildTab.HOME ->
                        if (state.profile.simpleHome) {
                            YoungHomeTab(state, actions, homeScroll, onSosCardVisible, onOpenShared = { onTab(ChildTab.SHARED) })
                        } else {
                            HomeTab(state, actions, homeScroll, onSosCardVisible)
                        }
                    ChildTab.MESSAGES -> MessagesTab(state.chat, actions)
                    ChildTab.RULES -> RulesTab(state.rules, actions)
                    ChildTab.SHARED -> SharedTab(state.shared, actions, state.compliance)
                    ChildTab.SETTINGS -> SettingsTab(state.settings, state.reinforced, actions)
                }
            }
        }
    }
}
