package fr.controleparental.essais.robot

import android.os.Bundle
import android.util.Base64
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import java.io.ByteArrayOutputStream
import org.junit.Test
import org.junit.runner.RunWith

/**
 * L'œil du banc d'essai (LOT 13c). Une seule action : décrire tout ce qui est
 * affiché, TOUTES FENÊTRES confondues (appli au premier plan, écran de pause posé
 * par-dessus, volet des notifications, boîtes de dialogue du système).
 *
 * Le banc d'essai (e2e/telephone-virtuel) appelle :
 *   adb shell am instrument -w -r -e class fr.controleparental.essais.robot.Robot#lireEcran \
 *       fr.controleparental.essais.robot.test/androidx.test.runner.AndroidJUnitRunner
 * et lit la description (XML encodé en base64) dans la ligne
 *   INSTRUMENTATION_STATUS: ecran=…
 * Toute la logique (attendre un texte, toucher un bouton) est côté banc d'essai,
 * qui touche l'écran avec `adb shell input tap`, comme un doigt.
 */
@RunWith(AndroidJUnit4::class)
class Robot {

    @Test
    fun lireEcran() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val appareil = UiDevice.getInstance(instrumentation)
        val description = ByteArrayOutputStream()
        appareil.dumpWindowHierarchy(description)
        val resultat = Bundle()
        resultat.putString("ecran", Base64.encodeToString(description.toByteArray(), Base64.NO_WRAP))
        instrumentation.sendStatus(0, resultat)
    }
}
