package fr.controleparental.child.enforce

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Revue d'intégration LOT 13a × 13d — la LECTURE de la pause n'écrit rien.
 *
 * Depuis le 13a, le moteur lit `PolicyCache.pauseActive` chaque seconde pendant
 * que les commandes s'exécutent dans une autre coroutine. Si la lecture effaçait
 * une pause expirée, elle pouvait effacer la pause qu'une commande « Pause » venait
 * d'écrire (le parent voyait « en pause », l'enfant non). PolicyCache dépend
 * d'Android (préférences chiffrées) : on vérifie la source du getter.
 */
class PauseReadSideEffectTest {

    private fun source(): String =
        listOf("src/main/java", "app/src/main/java")
            .map { File(it, "fr/controleparental/child/enforce/PolicyCache.kt") }
            .firstOrNull { it.isFile }?.readText()
            ?: error("PolicyCache.kt introuvable depuis ${File(".").absolutePath}")

    /** Corps du bloc qui suit [marker] (accolades équilibrées), commentaires de ligne ôtés. */
    private fun blockAfter(src: String, marker: Regex): String {
        val at = marker.find(src)?.range?.last ?: error("$marker introuvable")
        val open = src.indexOf('{', at)
        var depth = 0
        for (i in open until src.length) {
            when (src[i]) {
                '{' -> depth++
                '}' -> if (--depth == 0) return src.substring(open, i + 1).lines().joinToString("\n") { it.substringBefore("//") }
            }
        }
        error("bloc non fermé après $marker")
    }

    @Test fun pauseActiveGetterHasNoSideEffect() {
        val getter = blockAfter(source(), Regex("""var pauseActive: Boolean\s*\n\s*get\(\)"""))
        for (write in listOf("clearPause(", "writePause(", "startPause(", ".edit()", ".commit()", ".apply()")) {
            assertTrue("le getter de pauseActive ne doit pas écrire ($write) :\n$getter", write !in getter)
        }
        assertTrue("le getter décide avec PauseTimer.isActive", "PauseTimer.isActive(" in getter)
    }

    @Test fun pauseMessageOnlyAttachesToALivePause() {
        val body = blockAfter(source(), Regex("""fun setPauseMessage\(message: String\?\)"""))
        assertTrue("setPauseMessage vérifie la pause EFFECTIVE (pas une pause expirée) :\n$body", "pauseActive" in body)
    }
}
