package fr.controleparental.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.lang.reflect.Modifier

/**
 * Identifiants de notification : registre unique (NotificationIds), un identifiant
 * par usage, et aucun `notify(` / `startForeground(` qui le contourne.
 *
 * Deux constantes de même valeur font qu'une notification en REMPLACE une autre sans
 * bruit (un « site bloqué » effaçait « Tes parents ont verrouillé l'écran », revue
 * S17.5). Or l'invariant « aucune restriction active sans signal visible pour
 * l'enfant » repose sur ces notifications. Chaque lot ajoutant ses notifications
 * dans ses fichiers, la partie « sources » relève le premier argument de chaque
 * `notify(` / `startForeground(` et exige qu'il mène au registre.
 */
class NotificationIdsTest {

    // --- 1. Le registre lui-même -------------------------------------------------

    private fun registry(): Map<String, Int> = NotificationIds::class.java.declaredFields
        .filter { Modifier.isStatic(it.modifiers) && it.type == Int::class.javaPrimitiveType }
        .associate { it.name to it.getInt(null) }

    @Test fun registryValuesAreDistinctAndOutsideTheMessageRange() {
        val r = registry()
        val first = r.getValue("PARENT_MESSAGES_FIRST")
        val range = first until first + r.getValue("PARENT_MESSAGES_COUNT")
        val ids = r.filterKeys { it != "PARENT_MESSAGES_FIRST" && it != "PARENT_MESSAGES_COUNT" }
        assertTrue("registre vide ?", ids.size >= 10)
        val clashes = ids.entries.groupBy({ it.value }, { it.key }).filterValues { it.size > 1 }
        assertTrue("identifiants en double : $clashes", clashes.isEmpty())
        val inRange = ids.filterValues { it in range }
        assertTrue("dans la plage des messages du parent $range : $inRange", inRange.isEmpty())
    }

    // --- 2. Aucune notification hors registre (sources) ---------------------------

    private data class Site(val file: String, val arg: String, val registryName: String)

    /** Arguments non constants admis, et ce qui les couvre. */
    private val dynamicArgs = mapOf(
        "enforce/CommandExecutor.kt" to setOf("notifId"), // PARENT_MESSAGE_COMMAND ou plage PARENT_MESSAGES_*
    )

    private fun sourceRoot(): File =
        listOf("src/main/java", "app/src/main/java").map { File(it, "fr/controleparental/child") }
            .firstOrNull { it.isDirectory }
            ?: error("sources introuvables depuis ${File(".").absolutePath} : le test ne doit pas passer à vide")

    private val constRe = Regex("""const val (\w+)\s*=\s*([\w.]+)""")
    private val objectRe = Regex("""\bobject\s+(\w+)""")
    private val callRe = Regex("""(\.notify|\bstartForeground)\(""")
    private val registryRef = Regex("""^NotificationIds\.(\w+)$""")
    private val nameRe = Regex("""^[A-Za-z_][\w.]*$""")

    /** Arguments d'un appel (virgules de premier niveau), à partir de la parenthèse ouvrante [open]. */
    private fun args(src: String, open: Int): List<String> {
        val out = mutableListOf<String>()
        var depth = 0
        var inString = false
        val cur = StringBuilder()
        for (i in open until src.length) {
            val c = src[i]
            if (inString) { cur.append(c); if (c == '"' && src[i - 1] != '\\') inString = false; continue }
            when (c) {
                '"' -> { inString = true; cur.append(c) }
                '(', '{', '[' -> { if (depth++ > 0) cur.append(c) }
                ')', '}', ']' -> { if (--depth == 0) { out += cur.toString().trim(); return out }; cur.append(c) }
                ',' -> if (depth == 1) { out += cur.toString().trim(); cur.clear() } else cur.append(c)
                else -> cur.append(c)
            }
        }
        return out
    }

    private fun sites(): List<Site> {
        val root = sourceRoot()
        val files = root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
        fun rel(f: File) = f.relativeTo(root).invariantSeparatorsPath
        val consts = files.associate { f -> rel(f) to constRe.findAll(f.readText()).associate { it.groupValues[1] to it.groupValues[2] } }
        val fileOfObject = files.flatMap { f -> objectRe.findAll(f.readText()).map { it.groupValues[1] to rel(f) }.toList() }.toMap()
        val out = mutableListOf<Site>()
        for (f in files) {
            val here = rel(f)
            if (here == "NotificationIds.kt") continue
            val src = f.readText()
            for (m in callRe.findAll(src)) {
                // Mentions dans un commentaire (KDoc « `startForeground(location)` ») : ignorées.
                val lineStart = src.lastIndexOf('\n', m.range.first) + 1
                val line = src.substring(lineStart, m.range.first).trim()
                if (line.startsWith("*") || line.startsWith("//") || line.startsWith("/*") || "//" in line) continue
                if (src.substring(maxOf(0, m.range.first - 4), m.range.first).endsWith("fun ")) continue
                var a = args(src, m.range.last)
                if (m.groupValues[1] == "startForeground" && a.firstOrNull()?.matches(Regex("""this(@\w+)?""")) == true) a = a.drop(1)
                // notify(tag, id, notification) : l'identifiant est le 2e argument.
                if (m.groupValues[1] == ".notify" && a.size >= 3) a = a.drop(1)
                if (a.size < 2) fail("$here : appel ${m.value} illisible (${a.size} argument(s)) — revoir le test")
                val arg = a[0]
                if (arg.matches(Regex("""-?\d+"""))) fail("$here : identifiant numérique « $arg » — le déclarer dans NotificationIds")
                val direct = registryRef.find(arg)
                if (direct != null) {
                    out += Site(here, arg, direct.groupValues[1])
                    continue
                }
                if (!nameRe.matches(arg)) {
                    if (arg in dynamicArgs[here].orEmpty()) continue
                    fail("$here : identifiant calculé « $arg » — passer par NotificationIds (ou compléter dynamicArgs en justifiant)")
                }
                val (owner, name) = if ('.' in arg) {
                    (fileOfObject[arg.substringBeforeLast('.').substringAfterLast('.')] ?: here) to arg.substringAfterLast('.')
                } else here to arg
                val rhs = consts[owner]?.get(name)
                if (rhs == null) {
                    if (name in dynamicArgs[here].orEmpty()) continue
                    fail("$here : identifiant « $arg » non résolu en constante — le déclarer dans NotificationIds")
                }
                val reg = registryRef.find(rhs!!)?.groupValues?.get(1)
                if (reg == null) {
                    fail("$here : « $arg » = $rhs, hors du registre NotificationIds")
                    continue
                }
                out += Site(here, arg, reg)
            }
        }
        return out
    }

    @Test fun everyNotificationGoesThroughTheRegistry() {
        val r = registry()
        val unknown = sites().filter { it.registryName !in r }
        assertEquals("noms absents du registre", emptyList<Site>(), unknown)
        // Les messages du parent : même registre (ID dédié + plage).
        val exec = File(sourceRoot(), "enforce/CommandExecutor.kt").readText()
        assertTrue("CMD_MSG_NOTIF_ID → registre", "CMD_MSG_NOTIF_ID = NotificationIds.PARENT_MESSAGE_COMMAND" in exec)
        assertTrue("messages du fil → registre", "NotificationIds.parentMessage(m.id)" in exec)
        val plage = NotificationIds.PARENT_MESSAGES_FIRST until NotificationIds.PARENT_MESSAGES_FIRST + NotificationIds.PARENT_MESSAGES_COUNT
        for (id in listOf("", "m1", "ffffffff-ffff-ffff-ffff-ffffffffffff", "polygenelubricants")) {
            assertTrue("« $id » dans la plage", NotificationIds.parentMessage(id) in plage)
        }
    }

    @Test fun scanIsNotVacuous() {
        val seen = sites().map { "${it.file}:${it.registryName}" }.toSet()
        // Les notifications qui portent l'invariant « signal visible » doivent être vues.
        for (expected in listOf(
            "service/SupervisionService.kt:SUPERVISION",
            "service/SupervisionWatchdog.kt:SUPERVISION_STOPPED",
            "enforce/CommandExecutor.kt:SCREEN_LOCKED",
            "enforce/RingController.kt:RING",
            "filter/FilterNotifications.kt:FILTER_STATUS",
            "filter/FilterNotifications.kt:FILTER_BLOCKED",
            "filter/LocalDnsVpnService.kt:FILTER_STATUS",
            "enforce/PauseScreenController.kt:PAUSE_WARNING",
            "location/SosNotifier.kt:SOS_FOLLOW",
        )) assertTrue("$expected non relevé (expression régulière à revoir ?) parmi $seen", expected in seen)
    }
}
