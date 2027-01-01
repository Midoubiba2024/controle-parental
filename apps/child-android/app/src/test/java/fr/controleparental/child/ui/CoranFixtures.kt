package fr.controleparental.child.ui

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import fr.controleparental.child.coran.CoranLibrary
import fr.controleparental.child.coran.SuraIndex
import fr.controleparental.child.ui.tabs.CoranUi
import kotlinx.coroutines.runBlocking

/** L'onglet « Coran » avec le vrai texte livré dans l'application. */
object CoranFixtures {
    fun ui(): CoranUi {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val index = SuraIndex.load(context)
        return CoranUi(index = index, library = runBlocking { CoranLibrary.load(context, index) })
    }
}
