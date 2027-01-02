package fr.controleparental.child.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/**
 * LOT 16 — Pictogrammes au trait arrondi des maquettes (docs/maquettes/app-enfant).
 * Tracés repris des jeux d'icônes libres Feather (licence MIT) et Lucide (licence ISC),
 * y compris le bouclier de supervision, et redessinés en vectoriel dans l'APK (aucune
 * dépendance ajoutée) ; leurs licences sont jointes dans apps/child-android/licences/.
 * Chaque pictogramme est décoratif : le texte voisin ou la description portent le sens.
 */
object ChildIcons {

    private fun circle(cx: Float, cy: Float, r: Float) =
        "M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0"

    private fun icon(name: String, vararg paths: String, stroke: Float = 2f): ImageVector {
        val builder = ImageVector.Builder(
            name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f,
        )
        for (d in paths) {
            builder.addPath(
                pathData = addPathNodes(d),
                fill = null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = stroke,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
        return builder.build()
    }

    private const val SHIELD = "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"
    val Sos by lazy { icon("sos", SHIELD, "M12 8v5M12 16.5v.01", stroke = 2.2f) }
    val Phone by lazy {
        icon(
            "phone",
            "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 " +
                "2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3" +
                "a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
        )
    }
    val Home by lazy { icon("home", "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z") }
    val Rules by lazy {
        icon("rules", "M9 6h11M9 12h11M9 18h11", "m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17")
    }
    val Book by lazy { icon("book", "M12 6.5C10 5 7 4.5 3 4.5v13c4 0 7 .5 9 2 2-1.5 5-2 9-2v-13c-4 0-7 .5-9 2zM12 6.5v13") }
    val Eye by lazy { icon("eye", "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", circle(12f, 12f, 3f)) }
    val Settings by lazy {
        icon(
            "settings", circle(12f, 12f, 3f),
            "M9.93 5.31L10.38 2.54L13.62 2.54L14.07 5.31L15.27 5.81L17.54 4.16L19.84 6.46L18.19 8.73L18.69 9.93L21.46 10.38L21.46 13.62" +
                "L18.69 14.07L18.19 15.27L19.84 17.54L17.54 19.84L15.27 18.19L14.07 18.69L13.62 21.46L10.38 21.46L9.93 18.69L8.73 18.19" +
                "L6.46 19.84L4.16 17.54L5.81 15.27L5.31 14.07L2.54 13.62L2.54 10.38L5.31 9.93L5.81 8.73L4.16 6.46L6.46 4.16L8.73 5.81Z",
        )
    }
    val Moon by lazy { icon("moon", "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z") }
    val Message by lazy { icon("message", "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z") }
    val Speaker by lazy { icon("speaker", "M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14") }
    val Stop by lazy { icon("stop", "M6 6h12v12H6z") }
    val PlusCircle by lazy { icon("plus", circle(12f, 12f, 9f), "M12 8v8M8 12h8") }
    val Clock by lazy { icon("clock", circle(12f, 12f, 9f), "M12 7v5l3 2") }
    val Calendar by lazy {
        icon("calendar", "M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18M8 2v4M16 2v4")
    }
    val Apps by lazy { icon("apps", "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z") }
    val Check by lazy { icon("check", "M20 6 9 17l-5-5", stroke = 2.6f) }
    val CheckCircle by lazy { icon("check_circle", circle(12f, 12f, 9f), "m8 12 3 3 5-6") }
    val Alert by lazy {
        icon("alert", "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01")
    }
    val ChevronRight by lazy { icon("chevron_right", "m9 18 6-6-6-6") }
    val ChevronDown by lazy { icon("chevron_down", "m6 9 6 6 6-6") }
    val ChevronUp by lazy { icon("chevron_up", "m6 15 6-6 6 6") }
    val Smartphone by lazy {
        icon("smartphone", "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM12 18h.01")
    }
    val MapPin by lazy { icon("map_pin", "M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z", circle(12f, 10f, 2.5f)) }
    val Globe by lazy {
        icon("globe", circle(12f, 12f, 9f), "M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18")
    }
    val Lock by lazy { icon("lock", "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4") }
    val Info by lazy { icon("info", circle(12f, 12f, 9f), "M12 11v5M12 8h.01") }
    val Help by lazy { icon("help", circle(12f, 12f, 9f), "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01") }
    val File by lazy { icon("file", "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6") }
    val Heart by lazy {
        icon(
            "heart",
            "M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5" +
                "c0 2.3 1.5 4 3 5.5l7 7z",
        )
    }
    val Add by lazy { icon("add", "M4 12h16M12 4v16") }
    val Microphone by lazy { icon("microphone", "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1M12 19v3") }
    val Smile by lazy { icon("smile", circle(12f,12f,9f), "M8 14q4 5 8 0M9 9v1M15 9v1") }
    val More by lazy { icon("more", "M12 5v.1M12 12v.1M12 19v.1", stroke = 3.5f) }
    val Search by lazy { icon("search", circle(10f,10f,7f), "M15 15l6 6") }
    val Close by lazy { icon("close", "M5 5l14 14M5 19L19 5") }
    val Send by lazy { icon("send", "m22 2-7 20-4-9-9-4z", "M22 2 11 13") }
    val Bell by lazy { icon("bell", "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.9 1.9 0 0 0 3.4 0") }
    val Text by lazy { icon("text", "M4 7V5h16v2M9 19h6M12 5v14") }
    val Camera by lazy {
        icon("camera", "M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z", circle(12f, 13f, 4f))
    }
    val Picture by lazy {
        icon("picture", "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", circle(8.5f, 8.5f, 1.5f), "M21 15l-5-5L5 21")
    }
    val Video by lazy { icon("video", "M23 7l-7 5 7 5zM1 7a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z") }
    val Play by lazy { icon("play", "M7 4l13 8-13 8z") }
    val Reply by lazy { icon("reply", "M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2") }
    val Copy by lazy {
        icon("copy", "M9 11a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1")
    }
    val Trash by lazy {
        icon("trash", "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6")
    }
    val SelectBox by lazy { icon("select", "M9 11l3 3 10-10M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11") }
    val People by lazy {
        icon("people", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", circle(9f, 7f, 4f), "M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8")
    }
}
