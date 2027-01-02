package fr.controleparental.preuve.chiffrement

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 3 : exécutée APRÈS `adb reboot` complet de l'émulateur.
 * Prouve que les clés (sans biométrie ni verrouillage d'écran exigés) survivent au redémarrage.
 */
@RunWith(AndroidJUnit4::class)
class Phase3SurvieRedemarrageTest {
    @Test
    fun verifierSurvieApresRedemarrage() {
        assertEquals(2L, OutilsPreuveAndroid.versionCodeCourant())
        val rapport = OutilsPreuveAndroid.verifierSurvieCles("phase3_redemarrage_emulateur")
        OutilsPreuveAndroid.ecrireFichierJson(OutilsPreuveAndroid.FICHIER_RAPPORT_P3, rapport)
    }
}
