package fr.controleparental.child.ui

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * LOT 16 — Toutes les notifications de l'application portent SA petite icône (le logo),
 * jamais une icône du système : l'enfant reconnaît toujours d'où vient la notification
 * (transparence, et règle Google des applications de surveillance).
 */
class NotificationIconTest {

    private fun sources(): List<File> {
        val racine = listOf("src/main/java", "app/src/main/java").map(::File).first { it.isDirectory }
        return racine.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
    }

    @Test fun chaqueNotificationUtiliseLIconeDeLAppli() {
        val appels = sources().flatMap { f ->
            Regex("""setSmallIcon\(([^)]*)\)""").findAll(f.readText()).map { f.name to it.groupValues[1].trim() }.toList()
        }
        assertTrue("aucun setSmallIcon trouvé : contrôle inopérant", appels.size >= 10)
        val autres = appels.filter { it.second != "R.drawable.ic_notification" }
        assertTrue("icônes de notification hors logo : $autres", autres.isEmpty())
    }

    @Test fun plusAucuneIconeSystemeCommeIconeDeLAppli() {
        val manifeste = listOf("src/main/AndroidManifest.xml", "app/src/main/AndroidManifest.xml").map(::File).first { it.isFile }.readText()
        assertTrue("icône de l'application : le logo adaptatif", "android:icon=\"@mipmap/ic_launcher\"" in manifeste)
        assertTrue("icône ronde", "android:roundIcon=\"@mipmap/ic_launcher_round\"" in manifeste)
        assertTrue("plus de cadenas système", "@android:drawable/" !in manifeste)
    }
}
