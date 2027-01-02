package fr.controleparental.child.ui.tabs

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import fr.controleparental.child.R
import fr.controleparental.child.ui.components.AvatarPicture
import fr.controleparental.child.ui.components.BlockGap
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.components.ScreenPadding
import fr.controleparental.child.ui.components.readableWidth
import fr.controleparental.child.ui.theme.Avatar
import fr.controleparental.child.ui.theme.ChildStyle
import fr.controleparental.child.ui.theme.ChildThemeColors
import fr.controleparental.child.ui.theme.Look

@Composable
internal fun StylePage(style: ChildStyle, onChange: (ChildStyle) -> Unit, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val c = ChildThemeColors.current
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).readableWidth().padding(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(BlockGap),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.style_title), Modifier.weight(1f), style = MaterialTheme.typography.headlineMedium)
            TextButton(onClick = onClose, modifier = Modifier.testTag("style-retour")) {
                Text(stringResource(R.string.style_done))
            }
        }
        ProfilePhoto(style.image(c.young))
        ChildCard {
            Text(stringResource(R.string.style_image), style = MaterialTheme.typography.titleMedium)
            Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.SpaceBetween) {
                for (avatar in Avatar.entries) {
                    val label = stringResource(avatar.title)
                    val selected = style.image(c.young) == avatar
                    Column(
                        Modifier.weight(1f).testTag("image-${avatar.name}")
                            .selectable(selected, role = Role.RadioButton) { onChange(style.copy(avatar = avatar)) }
                            .semantics { contentDescription = label },
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        AvatarPicture(avatar)
                        RadioButton(selected, onClick = null, modifier = Modifier.padding(top = 8.dp))
                    }
                }
            }
        }
        ChildCard {
            Text(stringResource(R.string.style_colors), style = MaterialTheme.typography.titleMedium)
            Column(Modifier.selectableGroup()) {
                for (look in Look.entries) {
                    val label = when (look) {
                        Look.AMANA -> R.string.amana_name
                        Look.PRINCESS -> R.string.style_princess
                        Look.OCEAN -> R.string.style_ocean
                        Look.FOREST -> R.string.style_forest
                        Look.STARRY_NIGHT -> R.string.style_night
                    }
                    val palette = look.palette(c.dark, c.young)
                    StyleOption("palette-${look.name}", stringResource(label), style.look == look,
                        onClick = { onChange(style.copy(look = look)) }) {
                        Box(Modifier.size(28.dp).background(Color(palette.marque), CircleShape), contentAlignment = Alignment.Center) {
                            Box(Modifier.size(14.dp).background(Color(palette.marqueDoux), CircleShape))
                        }
                    }
                }
            }
        }
        ChildCard {
            Text(stringResource(R.string.settings_text_size), style = MaterialTheme.typography.titleMedium)
            Column(Modifier.selectableGroup()) {
                StyleOption("texte-systeme", stringResource(R.string.settings_text_size_value), !style.large, { onChange(style.copy(large = false)) })
                StyleOption("texte-grand", stringResource(R.string.style_large), style.large, { onChange(style.copy(large = true)) })
            }
        }
    }
}

@Composable
private fun StyleOption(tag: String, label: String, selected: Boolean, onClick: () -> Unit, sample: @Composable () -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag(tag)
            .selectable(selected, role = Role.RadioButton, onClick = onClick).padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected, onClick = null)
        sample()
        Text(label, style = MaterialTheme.typography.bodyLarge)
    }
}
