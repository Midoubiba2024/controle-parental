package fr.controleparental.child.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.sp
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextOverflow
import fr.controleparental.child.R
import fr.controleparental.child.ui.components.SosBar
import fr.controleparental.child.ui.model.ChildTab
import fr.controleparental.child.ui.model.ChildUiState
import fr.controleparental.child.ui.tabs.HomeTab
import fr.controleparental.child.ui.tabs.RulesTab
import fr.controleparental.child.ui.tabs.SettingsTab
import fr.controleparental.child.ui.tabs.SharedTab
import fr.controleparental.child.ui.tabs.YoungHomeTab
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

private data class TabSpec(val tab: ChildTab, val label: Int, val icon: ImageVector, val tag: String)

private val TABS = listOf(
    TabSpec(ChildTab.HOME, R.string.nav_home, ChildIcons.Home, "onglet-accueil"),
    TabSpec(ChildTab.RULES, R.string.nav_rules, ChildIcons.Rules, "onglet-regles"),
    TabSpec(ChildTab.SHARED, R.string.nav_shared, ChildIcons.Eye, "onglet-partage"),
    TabSpec(ChildTab.SETTINGS, R.string.nav_settings, ChildIcons.Settings, "onglet-reglages"),
)

/**
 * LOT 16 — Interface enfant en 4 onglets (Accueil, Mes règles, Partagé, Réglages),
 * SANS ÉTAT : tout vient de [state] et chaque geste passe par [actions].
 *
 * Invariant : le SOS et l'appel d'urgence (112) sont à UN appui depuis chaque onglet,
 * jamais masqués ni recouverts — gros bloc SOS en tête de l'accueil, barre SOS + 112
 * épinglée en haut des autres onglets, et sur l'accueil dès que le bloc SOS sort de
 * l'écran. [topBanner] : bandeau « notifications coupées » (MainActivity).
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ChildApp(
    state: ChildUiState,
    actions: ChildActions,
    tab: ChildTab,
    onTab: (ChildTab) -> Unit,
    /** Bloc SOS de l'accueil à l'écran (null = pas encore mesuré). */
    sosCardOnScreen: Boolean?,
    onSosCardVisible: (Boolean?) -> Unit,
    topBanner: @Composable () -> Unit = {},
) {
    val c = ChildThemeColors.current
    // Libellés des onglets : 14 sp, agrandis au plus de 20 % avec la taille du texte du
    // téléphone (quatre onglets sur la largeur d'un téléphone), comme la barre d'Android.
    val fontScale = LocalDensity.current.fontScale
    val labelSize = (14f * minOf(fontScale, 1.2f) / fontScale).sp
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
                            onClick = { onTab(spec.tab) },
                            icon = { Icon(spec.icon, contentDescription = null) },
                            label = {
                                Text(
                                    stringResource(spec.label),
                                    style = MaterialTheme.typography.labelSmall.copy(fontSize = labelSize),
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
            // Hors de l'accueil : barre épinglée (dans la mise en page, rien ne la recouvre).
            if (tab != ChildTab.HOME) SosBar(state.sos.busy, actions)
            Box(Modifier.weight(1f)) {
                when (tab) {
                    ChildTab.HOME ->
                        if (state.profile.simpleHome) {
                            YoungHomeTab(state, actions, onSosCardVisible, onOpenShared = { onTab(ChildTab.SHARED) })
                        } else {
                            HomeTab(state, actions, onSosCardVisible)
                        }
                    ChildTab.RULES -> RulesTab(state.rules, actions)
                    ChildTab.SHARED -> SharedTab(state.shared, actions)
                    ChildTab.SETTINGS -> SettingsTab(state.settings, state.reinforced, actions)
                }
                // Accueil défilé : le bloc SOS n'est plus visible → la barre se pose
                // par-dessus le haut du contenu (sans décaler la page).
                if (tab == ChildTab.HOME && sosCardOnScreen == false) {
                    SosBar(state.sos.busy, actions, Modifier.align(Alignment.TopCenter))
                }
            }
        }
    }
}
