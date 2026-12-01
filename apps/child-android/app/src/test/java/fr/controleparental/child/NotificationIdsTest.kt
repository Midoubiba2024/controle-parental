package fr.controleparental.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

/**
 * Identifiants de notification : UN par usage, dans toute l'app.
 *
 * Deux constantes de même valeur font qu'une notification en REMPLACE une autre sans
 * bruit (ex. : un site bloqué effaçait « Tes parents ont verrouillé l'écran »). Or
 * l'invariant « aucune restriction active sans signal visible pour l'enfant » repose
 * sur ces notifications. Chaque lot ajoutant ses propres constantes dans ses propres
 * fichiers, ce test lit les SOURCES : il relève le premier argument de chaque
 * `notify(` / `startForeground(` et le résout en constante `const val`.
 */
class NotificationIdsTest {

    private data class Id(val where: String, val name: String, val value: Int)

    /** Arguments non constants admis, et ce qui les couvre (vérifié plus bas). */
    private val dynamicArgs = mapOf(
        "enforce/CommandExecutor.kt" to setOf("notifId"), // CMD_MSG_NOTIF_ID ou plage MSG_NOTIF_BASE
        // LOT 14 : notify(tag = id du SOS, NOTIF_ID, …) — le 1er argument est l'étiquette ;
        // le numéro (SosNotifier.NOTIF_ID) est ajouté explicitement plus bas.
        "location/SosNotifier.kt" to setOf("sosId"),
    )
    private val messageRange = 3000..3999 // MSG_NOTIF_BASE + hash % 1000

    private fun sourceRoot(): File {
        val candidates = listOf("src/main/java", "app/src/main/java")
            .map { File(it, "fr/controleparental/child") }
        return candidates.firstOrNull { it.isDirectory }
            ?: error("sources introuvables depuis ${File(".").absolutePath} : le test ne doit pas passer à vide")
    }

    private val constRe = Regex("""const val (\w+)\s*=\s*(\d+)\b""")
    private val objectRe = Regex("""\bobject\s+(\w+)""")
    private val callRe = Regex(
        """(?:\.notify|startForeground)\(\s*(?:this(?:@\w+)?\s*,\s*)?([A-Za-z_][\w.]*)\s*,""",
    )

    private fun collect(): Pair<List<Id>, Map<String, Map<String, Int>>> {
        val root = sourceRoot()
        val files = root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
        val constsByFile = files.associate { f ->
            f.relativeTo(root).invariantSeparatorsPath to constRe.findAll(f.readText()).associate { it.groupValues[1] to it.groupValues[2].toInt() }
        }
        val fileOfObject = files.flatMap { f ->
            objectRe.findAll(f.readText()).map { it.groupValues[1] to f.relativeTo(root).invariantSeparatorsPath }.toList()
        }.toMap()
        val ids = mutableListOf<Id>()
        for (f in files) {
            val rel = f.relativeTo(root).invariantSeparatorsPath
            for (m in callRe.findAll(f.readText())) {
                val arg = m.groupValues[1]
                val (owner, name) = if ('.' in arg) {
                    val q = arg.substringBeforeLast('.')
                    (fileOfObject[q.substringAfterLast('.')] ?: rel) to arg.substringAfterLast('.')
                } else rel to arg
                val value = constsByFile[owner]?.get(name)
                if (value == null) {
                    if (name in dynamicArgs[rel].orEmpty()) continue
                    fail("$rel : identifiant de notification « $arg » non résolu en constante — " +
                        "déclarer une `const val` (ou compléter dynamicArgs en justifiant)")
                }
                ids += Id(owner, name, value!!)
            }
        }
        // Le message du parent : ID dédié + plage des messages sondés.
        val exec = constsByFile.getValue("enforce/CommandExecutor.kt")
        ids += Id("enforce/CommandExecutor.kt", "CMD_MSG_NOTIF_ID", exec.getValue("CMD_MSG_NOTIF_ID"))
        assertEquals("MSG_NOTIF_BASE", messageRange.first, exec.getValue("MSG_NOTIF_BASE"))
        // Suivi du SOS (LOT 14) : notification étiquetée par SOS, numéro constant.
        ids += Id("location/SosNotifier.kt", "NOTIF_ID", constsByFile.getValue("location/SosNotifier.kt").getValue("NOTIF_ID"))
        return ids.distinct() to constsByFile
    }

    @Test fun everyNotificationIdIsUsedForOnePurposeOnly() {
        val (ids, _) = collect()
        val clashes = ids.groupBy { it.value }.filterValues { group -> group.map { it.where to it.name }.distinct().size > 1 }
        assertTrue(
            "identifiants de notification en double : " +
                clashes.entries.joinToString("; ") { (v, g) -> "$v = " + g.joinToString(" / ") { "${it.where}:${it.name}" } },
            clashes.isEmpty(),
        )
        val inRange = ids.filter { it.value in messageRange }
        assertTrue("dans la plage des messages sondés $messageRange : $inRange", inRange.isEmpty())
    }

    @Test fun scanIsNotVacuous() {
        val (ids, _) = collect()
        val names = ids.map { "${it.where}:${it.name}" }
        // Les notifications qui portent l'invariant « signal visible » doivent être vues.
        for (expected in listOf(
            "service/SupervisionService.kt:NOTIF_ID",
            "service/SupervisionWatchdog.kt:NOTIF_ID",
            "enforce/CommandExecutor.kt:LOCK_NOTIF_ID",
            "enforce/RingController.kt:NOTIF_ID",
            "filter/FilterNotifications.kt:ID_STATUS",
            "filter/FilterNotifications.kt:ID_BLOCKED",
            "location/SosNotifier.kt:NOTIF_ID",
        )) assertTrue("$expected non relevé (expression régulière à revoir ?) parmi $names", expected in names)
    }
}
