package fr.controleparental.child.ui.components

import android.animation.ValueAnimator
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.database.ContentObserver
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.Surface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.foundation.layout.size
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import fr.controleparental.child.ui.theme.ChildThemeColors
import fr.controleparental.child.ui.theme.HomeSky

/** Pas d'horloge d'animation. Seul un changement d'inclinaison redessine le paysage. */
@Composable
private fun rememberTilt(visible: Boolean): State<Offset> {
    val context = LocalContext.current
    val view = LocalView.current
    val offset = remember { mutableStateOf(Offset.Zero) }
    if (visible) LifecycleResumeEffect(context, view) {
        val manager = context.getSystemService(SensorManager::class.java)
        val sensor = manager?.getDefaultSensor(Sensor.TYPE_GRAVITY)
            ?: manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        val power = context.getSystemService(PowerManager::class.java)
        var active = false
        var origin: Offset? = null
        val listener = object : SensorEventListener {
            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
            override fun onSensorChanged(event: SensorEvent) {
                if (!active) return
                val x = event.values[0]
                val y = event.values[1]
                val sample = when (view.display?.rotation) {
                    Surface.ROTATION_90 -> Offset(-y, -x)
                    Surface.ROTATION_180 -> Offset(-x, y)
                    Surface.ROTATION_270 -> Offset(y, x)
                    else -> Offset(x, -y)
                }
                val start = origin ?: sample.also { origin = it }
                val delta = sample - start
                val target = delta / maxOf(4f, delta.getDistance())
                val step = (target - offset.value) * 0.18f
                if (step.getDistance() > 0.006f) offset.value += step
            }
        }
        fun stop() {
            if (active) manager?.unregisterListener(listener)
            active = false
            origin = null
            offset.value = Offset.Zero
        }
        fun refresh() {
            if (power?.isPowerSaveMode == true || !ValueAnimator.areAnimatorsEnabled() ||
                Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) <= 0f
            ) stop()
            else if (!active && sensor != null) {
                active = manager?.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_UI) == true
            }
        }
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = refresh()
        }
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) = refresh()
        }
        ContextCompat.registerReceiver(context, receiver, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED)
        context.contentResolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE), false, observer)
        refresh()
        onPauseOrDispose {
            stop()
            context.contentResolver.unregisterContentObserver(observer)
            context.unregisterReceiver(receiver)
        }
    }
    return offset
}

/** Le décor est borné à cette zone sans texte. Les secours restent hors de ce dessin. */
@Composable
internal fun SkyHorizon(sky: HomeSky, fraction: Float?, flower: Boolean = fraction != null) {
    val c = ChildThemeColors.current
    val paper = androidx.compose.material3.MaterialTheme.colorScheme.background
    val top = Color(sky.top(c.dark))
    var visible by remember { mutableStateOf(false) }
    val tilt = rememberTilt(visible)
    // Transition finie seulement lors d'un changement du temps fourni par le moteur.
    // [flower] sans [fraction] : calcul pas encore connu, la fleur garde sa place puis s'ouvre.
    val progress = if (flower) animateFloatAsState(fraction ?: 0f, tween(550), label = "temps-restant") else null
    Canvas(Modifier.fillMaxWidth().height(if (flower) 210.dp else 92.dp).testTag("horizon").clipToBounds().onGloballyPositioned { visible = it.boundsInWindow().height > 0f }) {
        val sunset = sky == HomeSky.SUNSET
        val stops = when {
            sunset && c.dark -> listOf(top, Color(0xFF653D42), Color(0xFF925B41), paper)
            sunset -> listOf(top, Color(0xFFB26756), Color(0xFFF4BB83), paper)
            sky == HomeSky.NIGHT -> listOf(top, Color(0xFF283965), paper)
            c.dark -> listOf(top, Color(0xFF344451), paper)
            else -> listOf(top, if (sky == HomeSky.DAY) Color(0xFFDCEEF5) else Color(0xFFFFE6CC), paper)
        }
        drawRect(Brush.verticalGradient(stops))
        val shift = tilt.value * 6.dp.toPx()
        translate(shift.x, shift.y) {
            val w = size.width
            val h = size.height
            val sun = Offset(w * 0.87f, h * if (sunset) 0.55f else 0.32f)
            if (sky.evening) {
                repeat(if (c.young) 32 else 19) { i ->
                    val x = (i * 73 + 11) % 101 / 101f
                    val y = (i * 37 + 3) % 67 / 100f
                    drawCircle(Color.White.copy(alpha = 0.4f + (i % 5) * 0.12f), (0.8f + i % 3 * 0.35f).dp.toPx(), Offset(w * x, h * y))
                }
            }
            if (sky == HomeSky.NIGHT) {
                val r = 21.dp.toPx()
                val moon = Path().apply {
                    moveTo(0f, -r)
                    cubicTo(-1.6f*r, -0.75f*r, -0.65f*r, 1.8f*r, r, 0.52f*r)
                    cubicTo(-0.15f*r, 0.8f*r, -0.45f*r, -0.45f*r, 0f, -r)
                }
                translate(sun.x, sun.y) { drawPath(moon, Color(0xFFFFE8B1)) }
            } else {
                val gold = Color(if (c.dark) 0xFFE6AC79 else 0xFFFFD476)
                drawCircle(Brush.radialGradient(listOf(gold.copy(alpha = 0.55f), Color.Transparent), sun, 70.dp.toPx()), 70.dp.toPx(), sun)
                drawCircle(gold, 21.dp.toPx(), sun)
            }
            val mist = Color.White.copy(alpha = if (c.dark || sky.evening) 0.18f else 0.78f)
            cloud(Offset(w * 0.1f, h * 0.48f), 16.dp.toPx(), mist)
            cloud(Offset(w * 0.91f, h * 0.75f), 13.dp.toPx(), mist)
            if (c.young) cloud(Offset(0f, h * 0.84f), 12.dp.toPx(), mist)
            if (!sky.evening) {
                val ink = Color(sky.ink(c.dark)).copy(alpha = 0.48f)
                bird(Offset(w * 0.20f, h * 0.12f), ink)
                bird(Offset(w * 0.78f, h * 0.60f), ink)
            }
        }
        progress?.let { timeFlower(it.value, c.young, c.dark || sky.evening) }
    }
}

private fun DrawScope.cloud(at: Offset, r: Float, color: Color) {
    translate(at.x, at.y) {
        drawPath(Path().apply {
            moveTo(-2.6f*r, 0f)
            cubicTo(-2.6f*r, -r, -2f*r, -1.35f*r, -1.3f*r, -r)
            cubicTo(-0.8f*r, -2.35f*r, 0.65f*r, -2.2f*r, r, -1.2f*r)
            cubicTo(2f*r, -1.55f*r, 2.55f*r, -0.8f*r, 2.6f*r, 0f)
            close()
        }, color)
    }
}

private fun DrawScope.bird(at: Offset, color: Color) {
    val r = 10.dp.toPx()
    translate(at.x, at.y) {
        drawPath(Path().apply {
            moveTo(-r, 0f)
            quadraticBezierTo(-r/2, -r/2, 0f, 0f)
            quadraticBezierTo(r/2, -r/2, r, 0f)
        }, color, style = Stroke(1.7.dp.toPx(), cap = StrokeCap.Round))
    }
}

/** Deux carrés entrelacés dans une marge réservée, sans texte. */
@Composable
internal fun Zellige(color: Color) {
    Canvas(Modifier.size(42.dp, 38.dp).clipToBounds()) {
        val stroke = Stroke(1.dp.toPx())
        repeat(3) { i ->
            val x = size.width - i * 18.dp.toPx()
            val y = if (i == 1) size.height else center.y
            val ink = color.copy(alpha = 0.46f - 0.16f * i)
            translate(x, y) {
                repeat(2) { k ->
                    rotate(45f * k, Offset.Zero) {
                        val r = 11.dp.toPx()
                        drawRect(ink, Offset(-r, -r), androidx.compose.ui.geometry.Size(2*r, 2*r), style = stroke)
                    }
                }
                drawCircle(ink, 6.dp.toPx(), Offset.Zero, style = stroke)
            }
        }
    }
}
