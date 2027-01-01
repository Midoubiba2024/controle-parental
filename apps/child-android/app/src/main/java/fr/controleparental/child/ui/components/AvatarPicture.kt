package fr.controleparental.child.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.unit.dp
import fr.controleparental.child.ui.theme.Avatar
import fr.controleparental.child.ui.theme.ChildThemeColors

/** Dessins locaux en coordonnées 0 à 100. Le bouton porte le nom de l'image. */
@Composable
internal fun AvatarPicture(avatar: Avatar, modifier: Modifier = Modifier) {
    val shape = if (ChildThemeColors.current.young) CircleShape else MaterialTheme.shapes.medium
    Canvas(modifier.size(54.dp).background(Color(0xFFFFFAF0), shape)
        .border(2.dp, Color(0xFFCF9C66), shape).padding(5.dp)) {
        scale(size.minDimension / 100f, pivot = Offset.Zero) {
            when (avatar) {
                Avatar.UNICORN -> unicorn()
                Avatar.DOLPHIN -> dolphin()
                Avatar.FOX -> fox()
                Avatar.MOON -> moon()
            }
        }
    }
}

private val midnight = Color(0xFF22343E)
private val honey = Color(0xFFF2AA34)

private fun DrawScope.eye(x: Float, y: Float) {
    drawCircle(midnight, 4f, Offset(x, y))
    drawCircle(Color.White, 1.3f, Offset(x + 1f, y - 1f))
}

private fun DrawScope.unicorn() {
    val mane = Color(0xFFB3437B)
    drawPath(Path().apply {
        moveTo(39f, 35f); lineTo(18f, 6f); lineTo(26f, 42f); close()
    }, honey)
    for (i in 0..3) drawCircle(if (i % 2 == 0) mane else Color(0xFFF184A4), 16f, Offset(60f + 6f*i, 33f + i*14f))
    val head = Path().apply {
        moveTo(27f, 42f); quadraticBezierTo(31f, 27f, 47f, 27f)
        lineTo(56f, 10f); quadraticBezierTo(66f, 18f, 62f, 37f)
        cubicTo(79f, 51f, 61f, 66f, 78f, 88f)
        lineTo(36f, 88f); quadraticBezierTo(46f, 78f, 43f, 61f)
        lineTo(25f, 72f); cubicTo(13f, 76f, 5f, 60f, 16f, 53f); close()
    }
    drawPath(head, Color(0xFFFFEBEF))
    drawPath(head, mane, style = Stroke(3f))
    drawCircle(Color(0xFFDF87A2), 3f, Offset(20f, 61f))
    eye(39f, 44f)
}

private fun DrawScope.dolphin() {
    drawPath(Path().apply {
        moveTo(9f, 49f); lineTo(21f, 41f)
        quadraticBezierTo(30f, 22f, 48f, 25f)
        quadraticBezierTo(59f, 10f, 75f, 17f); lineTo(65f, 29f)
        quadraticBezierTo(90f, 40f, 77f, 76f)
        quadraticBezierTo(91f, 74f, 95f, 86f); lineTo(74f, 82f)
        quadraticBezierTo(58f, 94f, 53f, 84f); lineTo(70f, 74f)
        quadraticBezierTo(69f, 56f, 53f, 53f)
        quadraticBezierTo(39f, 66f, 30f, 64f); lineTo(36f, 53f)
        quadraticBezierTo(12f, 59f, 9f, 49f)
    }, Color(0xFF187EAC))
    drawPath(Path().apply {
        moveTo(14f, 51f); quadraticBezierTo(58f, 30f, 71f, 70f)
        quadraticBezierTo(54f, 46f, 26f, 54f); close()
    }, Color(0xFF9AE3EA))
    eye(33f, 39f)
    drawCircle(Color(0xFF58BBD9), 4f, Offset(16f, 26f))
    drawCircle(Color(0xFF58BBD9), 3f, Offset(23f, 16f))
}

private fun DrawScope.fox() {
    drawPath(Path().apply {
        moveTo(10f, 14f); lineTo(36f, 31f); lineTo(64f, 31f); lineTo(90f, 14f)
        lineTo(85f, 65f); lineTo(50f, 88f); lineTo(15f, 65f); close()
    }, Color(0xFFC65D30))
    drawPath(Path().apply {
        moveTo(14f, 59f); quadraticBezierTo(37f, 53f, 50f, 71f)
        quadraticBezierTo(63f, 53f, 86f, 59f); lineTo(50f, 87f); close()
    }, Color(0xFFFFDEB6))
    eye(32f, 51f); eye(68f, 51f)
    drawCircle(midnight, 6f, Offset(50f, 73f))
}

private fun DrawScope.moon() {
    drawPath(Path().apply {
        moveTo(53f, 11f); cubicTo(-9f, 16f, 7f, 108f, 70f, 83f)
        quadraticBezierTo(85f, 77f, 89f, 58f)
        cubicTo(53f, 76f, 28f, 41f, 53f, 11f)
    }, midnight)
    val star = Offset(70f, 31f)
    drawLine(honey, star - Offset(0f, 14f), star + Offset(0f, 14f), 6f, StrokeCap.Round)
    drawLine(honey, star - Offset(10f, 0f), star + Offset(10f, 0f), 6f, StrokeCap.Round)
    drawCircle(honey, 4f, Offset(86f, 14f))
}
