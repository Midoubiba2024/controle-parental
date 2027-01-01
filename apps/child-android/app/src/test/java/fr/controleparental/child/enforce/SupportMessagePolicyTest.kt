package fr.controleparental.child.enforce

import fr.controleparental.child.enforce.SupportMessagePolicy.Texts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * LOT 13d (T10) — dialogue système d'une appli en pause / d'un réglage verrouillé
 * en mode Renforcé : texte compréhensible pour l'enfant, effacé hors supervision.
 */
class SupportMessagePolicyTest {

    @Test fun reinforcedTextsOnlyWhileSupervisedAsDeviceOwner() {
        assertEquals(Texts.REINFORCED, SupportMessagePolicy.choose(enrolled = true, deviceOwner = true))
        // Désenrôlé mais encore propriétaire (retrait non confirmé par le serveur) :
        // plus rien n'est bloqué par nous → « tes parents ont… » serait faux.
        assertEquals(Texts.NONE, SupportMessagePolicy.choose(enrolled = false, deviceOwner = true))
        // Simple administrateur : il ne suspend rien, ne verrouille aucun réglage.
        assertEquals(Texts.NONE, SupportMessagePolicy.choose(enrolled = true, deviceOwner = false))
        assertEquals(Texts.NONE, SupportMessagePolicy.choose(enrolled = false, deviceOwner = false))
    }

    // --- Les textes eux-mêmes (res/values/strings.xml) ---------------------------

    private fun strings(): Map<String, String> {
        val file = listOf("src/main/res/values/strings.xml", "app/src/main/res/values/strings.xml")
            .map(::File).firstOrNull { it.isFile }
            ?: error("strings.xml introuvable depuis ${File(".").absolutePath}")
        return Regex("""<string name="([^"]+)"[^>]*>(.*?)</string>""", RegexOption.DOT_MATCHES_ALL)
            .findAll(file.readText())
            .associate { it.groupValues[1] to it.groupValues[2].replace("\\'", "'").replace("\\\"", "\"").trim() }
    }

    @Test fun shortMessageFitsTheDocumentedLimit() {
        val short = strings().getValue("admin_support_short")
        assertTrue("${short.length} caractères : $short", short.length <= SupportMessagePolicy.SHORT_MAX_CHARS)
    }

    @Test fun textsTellTheChildWhoAndWhereToLook() {
        val s = strings()
        val appName = s.getValue("app_name")
        for (key in listOf("admin_support_short", "admin_support_long")) {
            val text = s.getValue(key)
            assertTrue("$key doit nommer l'app ($appName)", appName in text)
            assertTrue("$key doit préciser la supervision", s.getValue("amana_supervision") in text)
            assertTrue("$key doit dire que c'est une règle des parents", "tes parents" in text.lowercase())
            // Tutoiement pour l'enfant ; jamais le vocabulaire d'entreprise du texte système.
            for (word in listOf(" vous ", " votre ", " vos ", "administrateur informatique", "entreprise", "IT admin")) {
                assertFalse("$key contient « ${word.trim()} »", word.lowercase() in " ${text.lowercase()} ")
            }
        }
        // Le long dit que les urgences restent possibles (le 112 n'est jamais bloqué).
        assertTrue("112" in s.getValue("admin_support_long"))
    }
}
