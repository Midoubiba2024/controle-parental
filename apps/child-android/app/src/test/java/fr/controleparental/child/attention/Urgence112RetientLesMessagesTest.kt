package fr.controleparental.child.attention

import fr.controleparental.child.compliance.RepoFiles
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 36 — Règle n° 3 : « Appel d'urgence 112 » (appli, écran de pause) et « Appeler papa / maman »
 * (carte SOS) retiennent les messages AVANT d'ouvrir le composeur. Attendre de voir le composeur au
 * premier plan laisserait passer un message pendant une à deux secondes, et sans l'accès aux données
 * d'usage il ne se voit jamais. Lu dans le code : l'écran de pause s'appuie sur le stockage chiffré
 * d'Android, qui n'existe pas dans les essais JVM. La retenue elle-même est essayée dans
 * [AttentionPolicyTest].
 */
class Urgence112RetientLesMessagesTest {

    @Test fun `le 112 de l'écran de pause retient les messages avant d'ouvrir le composeur`() =
        retientAvantDOuvrir("enforce/PauseScreenController.kt", "override fun onEmergency(", "start(dial)")

    @Test fun `le 112 de l'appli retient les messages avant d'ouvrir le composeur`() =
        retientAvantDOuvrir("ui/MyDataScreen.kt", "private fun openDialer(", "context.startActivity(")

    @Test fun `« Appeler papa ou maman » pendant un SOS retient les messages avant d'ouvrir le composeur`() =
        retientAvantDOuvrir("location/SosExtrasCard.kt", "private fun dial(", "context.startActivity(")

    @Test fun `aucun autre endroit de l'appli n'ouvre le composeur`() {
        val ouverture = Regex("Intent\\((Intent\\.ACTION_DIAL|SosCall\\.ACTION)")
        val trouves = File(RepoFiles.root, CODE).walkTopDown()
            .filter { it.extension == "kt" && ouverture.containsMatchIn(it.readText()) }.map { it.name }.toSortedSet()
        // AttentionCoordinator : le 112 de la carte et de l'écran de sonnerie, retenu dans emergencyPlan.
        assertEquals(
            "un nouveau bouton qui ouvre le composeur doit d'abord appeler AttentionCoordinator.onDialerOpening()",
            sortedSetOf("AttentionCoordinator.kt", "MyDataScreen.kt", "PauseScreenController.kt", "SosExtrasCard.kt"), trouves,
        )
    }

    private fun retientAvantDOuvrir(fichier: String, fonction: String, ouverture: String) {
        val code = corps(fichier, fonction)
        val retenue = code.indexOf("AttentionCoordinator.onDialerOpening()")
        assertTrue("$fichier : les messages ne sont pas retenus", retenue >= 0)
        assertTrue("$fichier : les messages sont retenus trop tard", retenue < code.indexOf(ouverture))
    }

    /** Le corps de la fonction, jusqu'à l'accolade fermante de même retrait. */
    private fun corps(fichier: String, fonction: String): String {
        val lignes = RepoFiles.text("$CODE/$fichier").lines()
        val debut = lignes.indexOfFirst { fonction in it }
        require(debut >= 0) { "« $fonction » introuvable dans $fichier" }
        val fin = lignes[debut].takeWhile { it == ' ' } + "}"
        return lignes.drop(debut).takeWhile { it != fin }.joinToString("\n")
    }

    private companion object {
        const val CODE = "apps/child-android/app/src/main/java/fr/controleparental/child"
    }
}
