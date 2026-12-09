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

    // --- LOT 20 — photos du SOS : file des fichiers préparés (sans métadonnées), dans
    //     le stockage PRIVÉ de l'appli (filesDir/sos-photos), effacés une fois envoyés.
    @Synchronized
    fun photos(nowWallMs: Long): List<SosPhotos.Photo> = SosPhotos.prune(SosPhotos.decode(prefs.getString(PHOTOS, null)), nowWallMs)

    @Synchronized
    fun addPhoto(photo: SosPhotos.Photo, jpeg: ByteArray) {
        photoFile(photo.id).apply { parentFile?.mkdirs() }.writeBytes(jpeg)
        val all = photos(photo.createdWallMs) + photo
        prefs.edit().putString(PHOTOS, SosPhotos.encode(all)).apply()
    }

    @Synchronized
    fun setPhotoState(id: String, state: SosPhotos.State, nowWallMs: Long) {
        val all = photos(nowWallMs).map { if (it.id == id) it.copy(state = state) else it }
        prefs.edit().putString(PHOTOS, SosPhotos.encode(all)).apply()
        if (state != SosPhotos.State.PENDING) photoFile(id).delete()
    }

    fun photoBytes(id: String): ByteArray? = photoFile(id).takeIf { it.isFile }?.readBytes()

    /** Fichiers locaux dont la photo n'est plus en file (envoyée, refusée, trop vieille). */
    @Synchronized
    fun cleanPhotoFiles(nowWallMs: Long) {
        val keep = photos(nowWallMs).filter { it.state == SosPhotos.State.PENDING }.map { "${it.id}.jpg" }.toSet()
        photoDir.listFiles()?.filter { it.name !in keep }?.forEach { it.delete() }
    }

    private val photoDir = java.io.File(context.applicationContext.filesDir, "sos-photos")
    private fun photoFile(id: String) = java.io.File(photoDir, "$id.jpg")

    fun contacts(): List<SosCall.Contact> = SosCall.parse(prefs.getString(CONTACTS, null)).orEmpty()

    fun channels(): SosCall.Channels? = SosCall.channels(prefs.getString(CHANNELS, null))

    fun saveChannels(c: SosCall.Channels) { prefs.edit().putString(CHANNELS, SosCall.encodeChannels(c)).apply() }

    fun saveContacts(contacts: List<SosCall.Contact>) {
        prefs.edit().putString(CONTACTS, SosCall.encode(contacts)).apply()
    }

    fun clear() { prefs.edit().clear().apply(); photoDir.listFiles()?.forEach { it.delete() } }

    private companion object {
        const val PREFS = "sos_extras"
        const val NOTES = "notes"
        const val CONFIRMED = "confirmed"
        const val CONTACTS = "contacts"
        const val PHOTOS = "photos"
        const val CHANNELS = "channels"
        const val MAX_NOTES = 60
        const val MAX_CONFIRMED = 20
    }
}
