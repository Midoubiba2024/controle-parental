package fr.controleparental.preuve.chiffrement

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Phase 2 : exécutée APRÈS `adb install -r` de l'APK v2 (versionCode = 2).
 * Prouve que les clés (AndroidKeyStore PURPOSE_AGREE_KEY sur API 31+, AES-wrap sur API 26-30,
 * et ECDSA Keystore sur toutes API) survivent intactes à la mise à jour de l'APK.
 */
@RunWith(AndroidJUnit4::class)
class Phase2SurvieMiseAJourTest {
    @Test
    fun verifierSurvieApresMiseAJourApk() {
        assertEquals(
            "L'APK doit avoir été mis à jour en versionCode=2 par adb install -r",
            2L,
            OutilsPreuveAndroid.versionCodeCourant(),
        )
        val rapport = OutilsPreuveAndroid.verifierSurvieCles("phase2_mise_a_jour_apk")
        OutilsPreuveAndroid.ecrireFichierJson(OutilsPreuveAndroid.FICHIER_RAPPORT_P2, rapport)
    }
}
