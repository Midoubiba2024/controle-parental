package fr.controleparental.child.data

import android.Manifest
import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.CallLog
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

/**
 * LOT 38 — Lecture du journal d'appels d'Android : aucune requête sans la fonction, l'accord de
 * l'enfant ET l'autorisation ; jamais le nom d'un contact. Le journal est FICTIF et compte les
 * requêtes reçues. Numéros FICTIFS (06 39 98 xx xx).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallLogCollectorTest {

    private class JournalFictif : ContentProvider() {
        class Ligne(val id: Long, val numero: String?, val presentation: Int?, val type: Int, val date: Long, val duree: Long)
        class Requete(val uri: Uri, val colonnes: List<String>, val filtre: String?, val valeurs: List<String>, val ordre: String?)

        val lignes = mutableListOf<Ligne>()
        val requetes = mutableListOf<Requete>()
        var enPanne = false

        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor {
            requetes += Requete(uri, projection!!.toList(), selection, selectionArgs.orEmpty().toList(), sortOrder)
            if (enPanne) throw SecurityException("lecture refusée")
            val apres = selectionArgs?.singleOrNull()?.toLong() ?: -1L
            val gardees = lignes.filter { it.id > apres }.let { if (sortOrder!!.endsWith("DESC")) it.asReversed() else it }
            val curseur = MatrixCursor(projection)
            for (l in gardees.take(uri.getQueryParameter("limit")?.toInt() ?: gardees.size)) {
                curseur.addRow(projection.map { colonne ->
                    when (colonne) {
                        CallLog.Calls._ID -> l.id
                        CallLog.Calls.NUMBER -> l.numero
                        CallLog.Calls.NUMBER_PRESENTATION -> l.presentation
                        CallLog.Calls.TYPE -> l.type
                        CallLog.Calls.DATE -> l.date
                        CallLog.Calls.DURATION -> l.duree
                        else -> error("colonne non prévue : $colonne")
                    }
                })
            }
            return curseur
        }
        override fun getType(uri: Uri): String? = null
        override fun insert(uri: Uri, values: ContentValues?): Uri? = error("jamais d'écriture")
        override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = error("jamais d'effacement")
        override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = error("jamais d'écriture")
    }

    private val appli: Application get() = ApplicationProvider.getApplicationContext()
    private val journal = JournalFictif()
    private var accord: CallSharing? = CallSharing("telephone-lea", "2026-12-20T09:00:00+00:00")

    private fun lecteur(presente: Boolean = true) = CallLogCollector(appli, sharing = { accord }, enabled = presente)

    @Before fun preparer() {
        ShadowContentResolver.registerProviderInternal(CallLog.AUTHORITY, journal)
        shadowOf(appli).grantPermissions(Manifest.permission.READ_CALL_LOG)
        journal.lignes += JournalFictif.Ligne(4, "0639980004", CallLog.Calls.PRESENTATION_ALLOWED, CallLog.Calls.INCOMING_TYPE, 4_000, 40)
        journal.lignes += JournalFictif.Ligne(5, "06 39 98 00 05", CallLog.Calls.PRESENTATION_ALLOWED, CallLog.Calls.OUTGOING_TYPE, 5_000, 50)
        journal.lignes += JournalFictif.Ligne(6, "112", CallLog.Calls.PRESENTATION_ALLOWED, CallLog.Calls.OUTGOING_TYPE, 6_000, 60)
        journal.lignes += JournalFictif.Ligne(7, "", CallLog.Calls.PRESENTATION_RESTRICTED, CallLog.Calls.MISSED_TYPE, 7_000, 0)
    }

    private fun aucuneLecture(lecteur: CallLogCollector) {
        assertFalse(lecteur.isEnabledAndGranted())
        assertNull(lecteur.lastId())
        assertNull(lecteur.after(0))
        assertEquals("requêtes au journal d'appels", 0, journal.requetes.size)
    }

    @Test fun sansLaFonctionAucuneLecture() = aucuneLecture(lecteur(presente = false))

    @Test fun sansLAccordDeLEnfantAucuneLecture() { accord = null; aucuneLecture(lecteur()) }

    @Test fun sansLAutorisationAndroidAucuneLecture() {
        shadowOf(appli).denyPermissions(Manifest.permission.READ_CALL_LOG)
        aucuneLecture(lecteur())
    }

    @Test fun retraitDeLAccordArretAussitot() {
        val l = lecteur()
        assertEquals(7L, l.lastId())
        accord = null
        journal.requetes.clear()
        aucuneLecture(l)
    }

    @Test fun laDerniereLigneSansLireAucunAppel() {
        assertEquals(7L, lecteur().lastId())
        val r = journal.requetes.single()
        assertEquals("seulement le numéro d'ordre", listOf(CallLog.Calls._ID), r.colonnes)
        assertEquals("une seule ligne", "1", r.uri.getQueryParameter("limit"))
        journal.lignes.clear()
        assertEquals("journal vide", 0L, lecteur().lastId())
    }

    @Test fun lesLignesSuivantesSansNomDeContactNiUrgence() {
        val lignes = lecteur().after(4)!!
        assertEquals(
            listOf(
                CallLogCollector.Entry(5, CallLogCollector.CallRow("outgoing", "+33639980005", 50_000, 5_000)),
                CallLogCollector.Entry(6, null),
                CallLogCollector.Entry(7, CallLogCollector.CallRow("missed", null, 0, 7_000)),
            ),
            lignes,
        )
        val r = journal.requetes.single()
        assertEquals(CallLog.Calls.CONTENT_URI, r.uri)
        assertEquals(
            setOf(
                CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.NUMBER_PRESENTATION,
                CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION,
            ),
            r.colonnes.toSet(),
        )
        assertTrue("jamais une ligne déjà vue", r.filtre!!.contains("_id > ?") && r.valeurs == listOf("4"))
    }

    @Test fun presentationAbsenteJugeSurLeNumero() {
        journal.lignes += JournalFictif.Ligne(8, "0639980008", null, CallLog.Calls.INCOMING_TYPE, 8_000, 1)
        assertEquals("+33639980008", lecteur().after(7)!!.single().call!!.number)
    }

    @Test fun journalIllisibleNEstPasUnJournalVide() {
        journal.enPanne = true
        assertNull(lecteur().lastId())
        assertNull(lecteur().after(0))
    }
}
