package fr.controleparental.child.ui.components

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import kotlin.math.ceil

internal fun litPetals(fraction: Float) = ceil(fraction.coerceIn(0f, 1f) * 12f).toInt()

/** Repère de rayon 100. L'anneau est exact, la rosace compte les douzièmes entamés. */
internal fun DrawScope.timeFlower(fraction: Float, young: Boolean, onDark: Boolean) {
    val radius = size.minDimension * 0.435f
    translate(center.x, center.y) {
        scale(radius / 100f, pivot = Offset.Zero) {
            val ink = when {
                onDark -> Color(0xFFFFD79F)
                young -> Color(0xFFB75635)
                else -> Color(0xFFA56523)
            }
            val stroke = Stroke(6f, cap = StrokeCap.Round)
            drawCircle(Color.White.copy(alpha = if (onDark) 0.26f else 0.9f), 100f, Offset.Zero, style = stroke)
            if (fraction > 0) drawArc(ink, -90f, fraction * 360f, false, Offset(-100f, -100f), Size(200f, 200f), style = stroke)
            if (young) blossom(fraction) else rosette(litPetals(fraction), onDark)
        }
    }
}

private fun DrawScope.blossom(fraction: Float) {
    val leaf = Color(0xFF528754)
    drawPath(Path().apply {
        moveTo(0f, -15f)
        quadraticBezierTo(5f, 29f, -6f, 76f)
    }, leaf, style = Stroke(6f, cap = StrokeCap.Round))
    repeat(2) { side ->
        translate(-2f, 52f + 6f * side) {
            scale(if (side == 0) -1f else 1f, 1f, Offset.Zero) {
                drawPath(Path().apply {
                    moveTo(0f, 0f)
                    quadraticBezierTo(10f, -26f, 43f, -20f)
                    quadraticBezierTo(32f, 4f, 0f, 0f)
                }, if (side == 0) Color(0xFF72A769) else leaf)
            }
        }
    }
    translate(0f, -21f) {
        // Même à zéro, le cœur reste lumineux et les pétales gardent leur couleur.
        val reach = 39f + 21f * fraction
        val width = reach * (0.36f + 0.19f * fraction)
        val petal = Path().apply {
            moveTo(0f, 0f)
            cubicTo(-width, -reach * 0.24f, -width, -reach * 1.15f, 0f, -reach * 0.88f)
            cubicTo(width, -reach * 1.15f, width, -reach * 0.24f, 0f, 0f)
        }
        val fill = Brush.linearGradient(listOf(Color(0xFFDB745A), Color(0xFFFFC4A5)), Offset.Zero, Offset(0f, -reach))
        repeat(6) { i ->
            rotate(i * 60f, Offset.Zero) {
                drawPath(petal, fill)
                drawPath(petal, Color(0xFFBB5135), style = Stroke(1.45f))
            }
        }
        drawCircle(Brush.radialGradient(listOf(Color(0xFFFFE384), Color(0xFFE7A431)), Offset.Zero, 14f), 14f, Offset.Zero)
        drawCircle(Color(0xFFCC862B), 14f, Offset.Zero, style = Stroke(1.5f))
    }
}

private fun DrawScope.rosette(count: Int, onDark: Boolean) {
    val petal = Path().apply {
        moveTo(0f, 0f)
        cubicTo(-21f, -16f, -21f, -58f, 0f, -80f)
        cubicTo(21f, -58f, 21f, -16f, 0f, 0f)
    }
    val edge = if (onDark) Color(0xFFFFE4B4) else Color(0xFF955418)
    val gold = Color(0xFFFFC662)
    val glow = Brush.linearGradient(listOf(gold.copy(alpha = 0.7f), lerp(gold, Color.White, 0.35f).copy(alpha = 0.48f)),
        Offset.Zero, Offset(0f, -80f))
    repeat(12) { i ->
        rotate(i * 30f, Offset.Zero) {
            if (i < count) drawPath(petal, glow)
            drawPath(petal, if (i < count) edge else edge.copy(alpha = 0.45f), style = Stroke(if (i < count) 2f else 1.3f))
        }
    }
    drawCircle(edge, 6f, Offset.Zero)
}
