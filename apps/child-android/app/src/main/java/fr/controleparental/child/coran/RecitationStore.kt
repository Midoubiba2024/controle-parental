package fr.controleparental.child.coran

import android.content.Context
import fr.controleparental.child.data.Http
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import okhttp3.Request

/**
 * Sons du récitateur, un fichier par aya, pris chez EveryAyah à la première écoute puis gardés
 * dans le dossier privé de l'application. Un son n'est joué que si son empreinte est exactement
 * celle attendue : un fichier coupé ou changé en route n'est jamais récité ni gardé.
 * Rien n'est envoyé : ni l'enfant, ni ce qu'il écoute ne sont connus de nos serveurs.
 */
class RecitationStore(
    private val dir: File,
    private val index: SuraIndex,
    private val checksums: ByteArray,
    /** Contenu du son « 002255 », ou null s'il n'a pas pu être téléchargé. */
    private val fetch: (String) -> ByteArray?,
) {
    init {
        require(checksums.size == index.ayaCount * MD5_BYTES) { "empreintes incomplètes" }
    }

    fun file(ref: AyaRef): File = File(dir, "${ref.audioName}.mp3")

    fun has(ref: AyaRef): Boolean = file(ref).length() > 0

    /** Son vérifié et prêt, téléchargé au besoin ; null sans réseau ou si l'empreinte diffère. */
    fun obtain(ref: AyaRef): File? {
        val target = file(ref)
        if (target.length() > 0) return target
        val bytes = fetch(ref.audioName) ?: return null
        val at = index.position(ref) * MD5_BYTES
        if (!MessageDigest.getInstance("MD5").digest(bytes).contentEquals(checksums.copyOfRange(at, at + MD5_BYTES))) return null
        var partial: File? = null
        return try {
            dir.mkdirs()
            partial = File.createTempFile(ref.audioName, ".part", dir)
            partial.writeBytes(bytes)
            target.takeIf { partial.renameTo(it) }
        } catch (_: IOException) {
            null   // téléphone plein
        } finally {
            partial?.delete()   // rien n'est gardé à moitié (sans effet une fois renommé)
        }
    }

    fun storedBytes(): Long = dir.listFiles().orEmpty().sumOf { it.length() }

    fun clear() {
        dir.listFiles().orEmpty().forEach { it.delete() }
    }

    companion object {
        private const val MD5_BYTES = 16

        fun create(context: Context, index: SuraIndex, edition: CoranEdition = CoranEdition.HAFS_HUSARY) = RecitationStore(
            dir = File(context.filesDir, "coran/${edition.audioId}"),
            index = index,
            checksums = context.assets.open(edition.checksumsAsset).use { it.readBytes() },
            fetch = { name ->
                try {
                    Http.client.newCall(Request.Builder().url("${edition.audioUrl}$name.mp3").build()).execute().use { r ->
                        if (r.isSuccessful) r.body?.bytes() else null
                    }
                } catch (_: IOException) {
                    null
                }
            },
        )
    }
}
