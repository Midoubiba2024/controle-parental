package fr.controleparental.child.location

import android.content.Context
import android.content.SharedPreferences

/**
 * LOT 20 — Mémoire LOCALE des compléments du SOS : file des messages de l'enfant
 * (hors ligne), SOS que le serveur connaît, et contacts « Appeler » synchronisés.
 * Seulement ce que l'enfant a lui-même écrit et les numéros que ses parents ont
 * choisi de lui montrer ; chaque message expire après SosExtras.MAX_AGE_MS.
 */
class SosExtrasStore(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @Synchronized
    fun notes(nowWallMs: Long): List<SosExtras.Note> = SosExtras.prune(SosExtras.decode(prefs.getString(NOTES, null)), nowWallMs)

    @Synchronized
    fun add(note: SosExtras.Note) {
        val all = notes(note.createdWallMs) + note
        prefs.edit().putString(NOTES, SosExtras.encode(all.takeLast(MAX_NOTES))).apply()
    }

    @Synchronized
    fun setState(id: String, state: SosExtras.State, nowWallMs: Long) {
        val all = notes(nowWallMs).map { if (it.id == id) it.copy(state = state) else it }
        prefs.edit().putString(NOTES, SosExtras.encode(all)).apply()
    }

    @Synchronized
    fun markConfirmed(sosId: String) {
        val set = confirmed() + sosId
        prefs.edit().putStringSet(CONFIRMED, set.toList().takeLast(MAX_CONFIRMED).toSet()).apply()
    }

    fun confirmed(): Set<String> = prefs.getStringSet(CONFIRMED, emptySet()).orEmpty().toSet()

    fun contacts(): List<SosCall.Contact> = SosCall.parse(prefs.getString(CONTACTS, null)).orEmpty()

    fun saveContacts(contacts: List<SosCall.Contact>) {
        prefs.edit().putString(CONTACTS, SosCall.encode(contacts)).apply()
    }

    fun clear() { prefs.edit().clear().apply() }

    private companion object {
        const val PREFS = "sos_extras"
        const val NOTES = "notes"
        const val CONFIRMED = "confirmed"
        const val CONTACTS = "contacts"
        const val MAX_NOTES = 60
        const val MAX_CONFIRMED = 20
    }
}
