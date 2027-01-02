package fr.controleparental.child.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaDataSource
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import fr.controleparental.child.R
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * Lot B3 — Pièces jointes de la conversation interne côté application enfant.
 *
 * Règle non négociable : aucune autorisation CAMERA, RECORD_AUDIO ni accès large
 * aux fichiers. Seuls les sélecteurs et applications du système fournissent des
 * URI temporaires choisis par l'enfant lui-même.
 */
object MessageAttachments {

    const val BUCKET = "message-attachments"
    const val MAX_IMAGES = 3
    const val MAX_IMAGE_BYTES = 5L * 1024 * 1024
    const val MAX_VIDEO_BYTES = 20L * 1024 * 1024
    const val MAX_AUDIO_BYTES = 10L * 1024 * 1024
    const val MAX_DOC_BYTES = 10L * 1024 * 1024
    const val MAX_VIDEO_SEC = 30
    const val MAX_AUDIO_SEC = 60
    const val MAX_IMAGE_DIM = 1600

    enum class Kind(val wire: String) {
        IMAGE("image"),
        VIDEO("video"),
        AUDIO("audio"),
        DOCUMENT("document");

        companion object {
            fun fromWire(v: String?): Kind? = entries.firstOrNull { it.wire == v?.lowercase() }
        }
    }

    data class PendingFile(
        val id: String = UUID.randomUUID().toString(),
        val kind: Kind,
        val mimeType: String,
        val fileName: String,
        val sizeBytes: Long,
        val durationSec: Int? = null,
        val uri: Uri? = null,
        val bytes: ByteArray? = null,
    )

    data class AttachmentUi(
        val id: String,
        val messageId: String,
        val kind: Kind,
        val fileName: String,
        val sizeBytes: Long,
        val durationSec: Int?,
        val storagePath: String,
        val expired: Boolean,
    )

    enum class ValidationError {
        TYPE_FORBIDDEN,
        MIX_NOT_ALLOWED,
        MAX_IMAGES,
        SINGLE_NON_IMAGE,
        TOO_LARGE,
        VIDEO_TOO_LONG,
        AUDIO_TOO_LONG,
        DURATION_UNKNOWN,
        AUDIO_UNREADABLE,
    }

    private val FORBIDDEN_EXTENSIONS = setOf(
        "apk", "aab", "exe", "msi", "bat", "cmd", "sh", "js", "vbs", "scr", "jar", "com", "pif", "svg",
    )

    private val ALLOWED_MIMES: Map<Kind, Set<String>> = mapOf(
        Kind.IMAGE to setOf("image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"),
        Kind.VIDEO to setOf("video/mp4", "video/quicktime", "video/webm", "video/3gpp"),
        Kind.AUDIO to setOf(
            "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/webm",
            "audio/3gpp", "audio/amr", "audio/wav", "audio/x-m4a",
        ),
        Kind.DOCUMENT to setOf(
            "application/pdf",
            "text/plain",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-powerpoint",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ),
    )

    private val MIME_ALIASES: Map<String, String> = mapOf(
        "audio/x-wav" to "audio/wav",
        "audio/m4a" to "audio/mp4",
        "audio/mp4a-latm" to "audio/mp4",
        "application/ogg" to "audio/ogg",
    )

    /** Ramène les variantes MIME mobiles au type officiel du compartiment Storage. */
    fun normalizeMime(mimeType: String?): String {
        val clean = mimeType?.trim()?.lowercase().orEmpty()
        return MIME_ALIASES[clean] ?: clean
    }

    /** Logique PURE : classe un type MIME + nom de fichier, ou null si interdit (APK, EXE, SVG…). */
    fun classify(mimeType: String?, fileName: String): Pair<Kind, String>? {
        val ext = fileName.substringAfterLast('.', "").lowercase()
        if (ext in FORBIDDEN_EXTENSIONS) return null
        val normalized = normalizeMime(mimeType).ifBlank { inferMimeFromExt(ext) }
        for ((kind, allowed) in ALLOWED_MIMES) {
            if (normalized in allowed) return kind to normalized
        }
        return null
    }

    private fun inferMimeFromExt(ext: String): String = when (ext) {
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        "webp" -> "image/webp"
        "mp4" -> "video/mp4"
        "mov" -> "video/quicktime"
        "mp3" -> "audio/mpeg"
        "m4a" -> "audio/mp4"
        "ogg" -> "audio/ogg"
        "wav" -> "audio/wav"
        "3gp" -> "audio/3gpp"
        "amr" -> "audio/amr"
        "pdf" -> "application/pdf"
        "txt" -> "text/plain"
        "doc" -> "application/msword"
        "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        "xls" -> "application/vnd.ms-excel"
        "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        "ppt" -> "application/vnd.ms-powerpoint"
        "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        else -> ""
    }

    /** Plafond en octets par catégorie de pièce jointe. */
    fun maxBytesFor(kind: Kind): Long = when (kind) {
        Kind.IMAGE -> MAX_IMAGE_BYTES
        Kind.VIDEO -> MAX_VIDEO_BYTES
        Kind.AUDIO -> MAX_AUDIO_BYTES
        Kind.DOCUMENT -> MAX_DOC_BYTES
    }

    /**
     * Lecture bornée par blocs : lit au plus [maxBytes] octets et s'arrête aussitôt
     * au (maxBytes + 1)-ième octet (renvoie null → TOO_LARGE, sans jamais charger un
     * fichier arbitrairement grand en mémoire).
     */
    fun readStreamBounded(input: InputStream, maxBytes: Long): ByteArray? {
        if (maxBytes <= 0L) return null
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8 * 1024)
        var total = 0L
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > maxBytes) return null
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /** Logique PURE : vérifie les règles B3 avant ajout à la liste en attente. */
    fun validateAddition(
        existing: List<PendingFile>,
        kind: Kind,
        sizeBytes: Long,
        durationSec: Int?,
    ): ValidationError? {
        if (kind == Kind.IMAGE) {
            if (existing.any { it.kind != Kind.IMAGE }) return ValidationError.MIX_NOT_ALLOWED
            if (existing.size >= MAX_IMAGES) return ValidationError.MAX_IMAGES
            if (sizeBytes <= 0 || sizeBytes > MAX_IMAGE_BYTES) return ValidationError.TOO_LARGE
            return null
        }
        if (existing.isNotEmpty()) return ValidationError.SINGLE_NON_IMAGE
        return when (kind) {
            Kind.VIDEO -> when {
                sizeBytes <= 0 || sizeBytes > MAX_VIDEO_BYTES -> ValidationError.TOO_LARGE
                durationSec == null -> ValidationError.DURATION_UNKNOWN
                durationSec > MAX_VIDEO_SEC -> ValidationError.VIDEO_TOO_LONG
                else -> null
            }
            Kind.AUDIO -> when {
                sizeBytes <= 0 || sizeBytes > MAX_AUDIO_BYTES -> ValidationError.TOO_LARGE
                durationSec == null -> ValidationError.DURATION_UNKNOWN
                durationSec > MAX_AUDIO_SEC -> ValidationError.AUDIO_TOO_LONG
                else -> null
            }
            Kind.DOCUMENT -> if (sizeBytes <= 0 || sizeBytes > MAX_DOC_BYTES) ValidationError.TOO_LARGE else null
            Kind.IMAGE -> null
        }
    }

    /** Réduit une image et retire ses métadonnées EXIF en la ré-encodant en JPEG ≤ 1600 px. */
    fun compressImageFromUri(context: Context, uri: Uri): ByteArray? {
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) } ?: return null
        val maxSide = maxOf(bounds.outWidth, bounds.outHeight)
        if (maxSide <= 0) return null
        var sample = 1
        while (maxSide / (sample * 2) >= MAX_IMAGE_DIM) sample *= 2
        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
        val raw = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, decodeOpts) } ?: return null
        val scaled = if (maxOf(raw.width, raw.height) > MAX_IMAGE_DIM) {
            val ratio = MAX_IMAGE_DIM.toFloat() / maxOf(raw.width, raw.height).toFloat()
            Bitmap.createScaledBitmap(raw, (raw.width * ratio).toInt().coerceAtLeast(1), (raw.height * ratio).toInt().coerceAtLeast(1), true)
                .also { if (it !== raw) raw.recycle() }
        } else raw
        return try {
            ByteArrayOutputStream().use { out ->
                scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
                out.toByteArray()
            }
        } finally {
            scaled.recycle()
        }
    }

    /** Prépare un fichier issu d'un sélecteur système pour aperçu et envoi. */
    fun prepareFromUri(
        context: Context,
        uri: Uri,
        existing: List<PendingFile>,
        expectedKind: Kind? = null,
    ): Pair<PendingFile?, ValidationError?> {
        val resolver = context.contentResolver
        var displayName = "fichier"
        var size = -1L
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = c.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0 && !c.isNull(nameIdx)) displayName = c.getString(nameIdx)
                    if (sizeIdx >= 0 && !c.isNull(sizeIdx)) size = c.getLong(sizeIdx)
                }
            }
        }
        val unknown = if (expectedKind == Kind.AUDIO) ValidationError.AUDIO_UNREADABLE else ValidationError.TYPE_FORBIDDEN
        val detectedMime = try { resolver.getType(uri) } catch (_: Exception) { return null to unknown }
        val classified = classify(detectedMime, displayName) ?: return null to unknown
        val (kind, mime) = classified
        if (expectedKind != null && kind != expectedKind) return null to ValidationError.TYPE_FORBIDDEN

        if (kind == Kind.IMAGE) {
            val jpeg = compressImageFromUri(context, uri) ?: return null to ValidationError.TYPE_FORBIDDEN
            val err = validateAddition(existing, Kind.IMAGE, jpeg.size.toLong(), null)
            if (err != null) return null to err
            val cleanName = displayName.substringBeforeLast('.').ifBlank { "photo" } + ".jpg"
            return PendingFile(kind = Kind.IMAGE, mimeType = "image/jpeg", fileName = cleanName, sizeBytes = jpeg.size.toLong(), bytes = jpeg) to null
        }

        val maxBytes = maxBytesFor(kind)
        if (size > maxBytes) return null to ValidationError.TOO_LARGE
        // Le droit temporaire du dictaphone peut manquer ou expirer avant l'envoi.
        // Durée, écoute et envoi portent sur les mêmes octets, même si la taille est connue.
        val rawBytes = if (size <= 0L || kind == Kind.AUDIO) {
            val unreadable = if (kind == Kind.AUDIO) ValidationError.AUDIO_UNREADABLE else ValidationError.TOO_LARGE
            try {
                val stream = resolver.openInputStream(uri) ?: return null to unreadable
                val bytes = stream.use { readStreamBounded(it, maxBytes) } ?: return null to ValidationError.TOO_LARGE
                if (bytes.isEmpty()) return null to unreadable
                bytes
            } catch (_: Exception) { return null to unreadable }
        } else null
        val finalSize = rawBytes?.size?.toLong() ?: size
        val durationSec = if (kind == Kind.VIDEO || kind == Kind.AUDIO) {
            runCatching {
                val mmr = MediaMetadataRetriever()
                try {
                    if (kind == Kind.AUDIO) mmr.setDataSource(AudioSource(requireNotNull(rawBytes)))
                    else mmr.setDataSource(context, uri)
                    mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?.let { ((it + 999) / 1000).toInt() }
                } finally {
                    mmr.release()
                }
            }.getOrNull()
        } else null

        if (kind == Kind.AUDIO && (durationSec == null || durationSec <= 0)) return null to ValidationError.AUDIO_UNREADABLE
        val err = validateAddition(existing, kind, finalSize, durationSec)
        if (err != null) return null to err
        return PendingFile(
            kind = kind,
            mimeType = mime,
            fileName = displayName.take(180),
            sizeBytes = finalSize,
            durationSec = durationSec,
            uri = uri,
            bytes = rawBytes,
        ) to null
    }

    class AudioSource(private val bytes: ByteArray) : MediaDataSource() {
        override fun getSize() = bytes.size.toLong()
        override fun close() = Unit
        override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
            if (size == 0) return 0
            if (position < 0 || position >= bytes.size) return -1
            val start = position.toInt()
            val count = minOf(size, bytes.size - start)
            bytes.copyInto(buffer, offset, start, start + count)
            return count
        }
    }

    /** Fichier temporaire dans cache/msg-capture/ pour TakePicture (FileProvider, sans CAMERA). */
    fun newCaptureFile(context: Context): File {
        val dir = File(context.cacheDir, "msg-capture").apply { mkdirs() }
        return File(dir, "capture-${UUID.randomUUID()}.jpg")
    }

    /** Supprime une capture temporaire dès qu'elle n'est plus utile (préparation, annulation, retrait, envoi). */
    fun cleanupCaptureFile(file: File?) {
        if (file != null) runCatching { file.delete() }
    }

    fun cleanupCaptureDir(context: Context) {
        runCatching { File(context.cacheDir, "msg-capture").deleteRecursively() }
    }

    /** Supprime les anciens fichiers temporaires de capture (antérieurs à [olderThanMs]) sans jamais supprimer le dossier. */
    fun cleanupStaleCaptures(
        context: Context,
        activePath: String? = null,
        olderThanMs: Long = Long.MAX_VALUE,
    ) {
        runCatching {
            val dir = File(context.cacheDir, "msg-capture")
            if (!dir.isDirectory) return@runCatching
            val keep = activePath?.let { runCatching { File(it).canonicalPath }.getOrDefault(it) }
            dir.listFiles()?.forEach { f ->
                if (!f.isFile) return@forEach
                val path = runCatching { f.canonicalPath }.getOrDefault(f.absolutePath)
                if (path != keep && f.lastModified() < olderThanMs) f.delete()
            }
        }
    }

    /** Logique PURE : les pièces attendues sont-elles déjà rattachées à ce message côté serveur ? */
    fun alreadyAttached(existingCount: Int, files: List<PendingFile>): Boolean {
        if (files.isEmpty()) return true
        if (existingCount <= 0) return false
        return if (files.all { it.kind == Kind.IMAGE }) existingCount >= files.size else existingCount >= 1
    }

    fun formatSize(context: Context, bytes: Long): String = when {
        bytes < 1024L * 1024L -> context.getString(R.string.messages_attach_size_kb, (bytes / 1024L).coerceAtLeast(1L))
        else -> context.getString(R.string.messages_attach_size_mb, bytes / (1024.0 * 1024.0))
    }

    /** Téléverse et rattache les pièces jointes préparées à un message. */
    suspend fun uploadAll(
        context: Context,
        client: SupabaseClient,
        childId: String,
        messageId: String,
        files: List<PendingFile>,
    ): Boolean {
        if (files.isEmpty()) return true
        // Nouvel essai après coupure : si les pièces sont déjà rattachées à ce message,
        // considérer l'envoi réussi sans retéléverser ni laisser de fichier orphelin.
        val existing = client.get(
            "message_attachments",
            "child_id=eq.$childId&message_id=eq.$messageId&select=id",
        )
        if (existing !is SupabaseClient.GetResult.Ok) return false
        val existingCount = runCatching { JSONArray(existing.body).length() }.getOrNull() ?: return false
        if (alreadyAttached(existingCount, files)) return true
        val ids = JSONArray()
        for (f in files) {
            val payload = f.bytes ?: f.uri?.let { uri ->
                runCatching {
                    context.contentResolver.openInputStream(uri)?.use { readStreamBounded(it, maxBytesFor(f.kind)) }
                }.getOrNull()
            } ?: return false

            val args = JSONObject()
                .put("p_child_id", childId)
                .put("p_kind", f.kind.wire)
                .put("p_mime_type", f.mimeType)
                .put("p_file_name", f.fileName)
                .put("p_size_bytes", payload.size.toLong())
            if (f.durationSec != null) args.put("p_duration_sec", f.durationSec)

            val prep = client.rpc("attachment_prepare_upload", args) as? SupabaseClient.GetResult.Ok ?: return false
            val meta = runCatching { JSONObject(prep.body) }.getOrNull() ?: return false
            val id = meta.optString("id").takeIf { it.isNotBlank() } ?: return false
            val path = meta.optString("storage_path").takeIf { it.isNotBlank() } ?: return false

            if (client.storageUpload(BUCKET, path, payload, f.mimeType) !is SupabaseClient.Result.Ok) return false
            ids.put(id)
        }
        val linkArgs = JSONObject()
            .put("p_attachment_ids", ids)
            .put("p_message_id", messageId)
        return client.rpc("attachment_attach_message", linkArgs) is SupabaseClient.GetResult.Ok
    }

    /** Efface silencieusement les fichiers expirés (> 30 j) ou en file de l'enfant dans Storage (sans service_role). */
    suspend fun purgeExpired(client: SupabaseClient, childId: String) {
        val res = client.rpc("attachments_expired_paths", JSONObject().put("p_child_id", childId))
        val body = (res as? SupabaseClient.GetResult.Ok)?.body ?: return
        val arr = runCatching { JSONArray(body) }.getOrNull() ?: return
        if (arr.length() == 0) return
        val ids = JSONArray()
        val paths = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.optString("id")
            val p = o.optString("storage_path")
            if (id.isNotBlank() && p.isNotBlank()) {
                ids.put(id)
                paths += p
            }
        }
        if (paths.isEmpty()) return
        // La garde serveur (attachments_mark_purged) vérifie storage.objects et ne marque
        // que les lignes dont le fichier n'existe plus (y compris orphelins ou après coupure).
        if (client.storageRemove(BUCKET, paths) is SupabaseClient.Result.Ok) {
            client.rpc("attachments_mark_purged", JSONObject().put("p_ids", ids))
        }
    }
}
