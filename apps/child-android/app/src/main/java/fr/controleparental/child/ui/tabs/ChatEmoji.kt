package fr.controleparental.child.ui.tabs

import android.content.Context
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import fr.controleparental.child.R
import fr.controleparental.child.ui.theme.ChildThemeColors

@Composable
internal fun EmojiPanel(insert: (String) -> Unit) {
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences("chat_emoji", Context.MODE_PRIVATE) }
    var recent by remember { mutableStateOf(prefs.getString("recent", "").orEmpty().split(" ").filter(String::isNotBlank)) }
    val young = ChildThemeColors.current.young
    val labels = listOf(stringResource(R.string.chat_recent)) + stringArrayResource(R.array.chat_emoji_labels).toList()
    val groups = listOf(recent) + stringArrayResource(R.array.chat_emoji_data).map { it.split(" ") }
    var group by remember { mutableStateOf(if (recent.isEmpty()) 1 else 0) }
    val size = if (young) 32.sp else 23.sp
    val cell = with(LocalDensity.current) { maxOf(if (young) 60.dp else 48.dp, size.toDp() + 14.dp) }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            labels.forEachIndexed { index, label ->
                val glyph = if (index == 0) stringResource(R.string.chat_recent_icon) else groups[index].first()
                FilledTonalIconToggleButton(group == index, { group = index }) {
                    Text(glyph, Modifier.clearAndSetSemantics { contentDescription = label })
                }
            }
        }
        Text(labels[group], Modifier.padding(horizontal = 10.dp), style = MaterialTheme.typography.labelSmall)
        if (groups[group].isEmpty()) Text(stringResource(R.string.chat_no_recent))
        key(group) {
            LazyVerticalGrid(GridCells.Adaptive(cell), Modifier.heightIn(max = 160.dp)) {
                items(groups[group], key = { it }) { emoji ->
                    IconButton({
                        insert(emoji)
                        recent = (listOf(emoji) + recent).distinct().take(24)
                        prefs.edit().putString("recent", recent.joinToString(" ")).apply()
                    }, Modifier.height(cell)) { Text(emoji, fontSize = size, lineHeight = size) }
                }
            }
        }
    }
}
