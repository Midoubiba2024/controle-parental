package fr.controleparental.child.ui.tabs

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.IconBadge
import fr.controleparental.child.ui.components.Zellige
import fr.controleparental.child.ui.theme.ChildIcons
import fr.controleparental.child.ui.theme.ChildThemeColors

/** La carte ne charge ni le livre ni le lecteur audio. Le marque-page est relu à chaque retour. */
@Composable
internal fun HomeCoranCard(onOpen: () -> Unit) {
    val context = LocalContext.current
    val bookmark = remember(context) { context.bookmark() }
    val c = ChildThemeColors.current
    val regular = LocalDensity.current.fontScale <= 1f
    ChildCard(
        modifier = Modifier.testTag("accueil-coran").clip(MaterialTheme.shapes.large)
            .clickable(role = Role.Button, onClick = onOpen),
        color = if (c.young) c.homeCoran else MaterialTheme.colorScheme.surface,
        contentColor = if (c.young) c.onHomeCard else MaterialTheme.colorScheme.onSurface,
        borderColor = if (c.young) null else c.homeCoran,
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            if (regular) IconBadge(ChildIcons.Book, bg = c.gold, tint = c.onGold, size = 42.dp)
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.home_coran_title), style = MaterialTheme.typography.titleMedium)
                Text(
                    if (bookmark == null) stringResource(R.string.home_coran_choose)
                    else stringResource(R.string.coran_resume, bookmark.first.french, bookmark.second),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            if (regular) Zellige(if (c.young) c.gold else c.homeCoran)
            Icon(ChildIcons.ChevronRight, contentDescription = null)
        }
    }
}
