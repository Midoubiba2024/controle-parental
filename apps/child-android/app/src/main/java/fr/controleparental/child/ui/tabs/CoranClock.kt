package fr.controleparental.child.ui.tabs

import android.content.Context
import android.os.PowerManager
import android.os.SystemClock
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import fr.controleparental.child.R
import kotlinx.coroutines.delay

/** Temps monotone, sans heure de début persistante ni historique des ouvertures. */
internal class ReadingClock(initial: Long) {
    var total = initial
        private set
    private var since: Long? = null

    fun sample(now: Long, visible: Boolean, interactive: Boolean): Long {
        val start = since
        if (start != null && interactive) total += (now - start).coerceAtLeast(0)
        since = now.takeIf { visible && interactive }
        return total
    }
}

@Composable
internal fun ReadingTime(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val owner = @Suppress("DEPRECATION") androidx.compose.ui.platform.LocalLifecycleOwner.current
    val prefs = remember { context.getSharedPreferences("coran", Context.MODE_PRIVATE) }
    val screen = remember { context.getSystemService(PowerManager::class.java) }
    val clock = remember { ReadingClock(prefs.getLong("reading_ms", 0)) }
    var seconds by remember { mutableLongStateOf(clock.total / 1000) }

    fun sample(active: Boolean, save: Boolean) {
        val elapsed = clock.sample(SystemClock.uptimeMillis(), active, screen?.isInteractive == true)
        seconds = elapsed / 1000
        if (save) prefs.edit().putLong("reading_ms", elapsed).apply()
    }

    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) sample(true, false)
            if (event == Lifecycle.Event.ON_PAUSE) sample(false, true)
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer); sample(false, true) }
    }
    LaunchedEffect(owner) {
        var ticks = 0
        while (true) {
            delay(1000)
            if (owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                sample(true, ++ticks % 15 == 0)
            }
        }
    }
    Text(
        stringResource(R.string.coran_elapsed, seconds / 3600, seconds / 60 % 60, seconds % 60),
        modifier.testTag("coran-temps"), style = MaterialTheme.typography.labelMedium,
    )
}
