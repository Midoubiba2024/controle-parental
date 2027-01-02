package fr.controleparental.child.location

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import java.io.ByteArrayOutputStream

/**
 * LOT 20 — Prépare une photo choisie ou prise par l'enfant pour son SOS, ou pour un message à
 * ses parents (MessageAttachments) : lecture de
 * l'image (l'adresse donnée par le sélecteur ou l'appareil photo du système, aucune
 * autorisation), redressement, réduction à SosPhotos.MAX_SIDE pixels, ré-encodage JPEG,
 * puis suppression de toute métadonnée (JpegMetadata). Rien n'est lu d'autre.
 */
object SosPhotoSanitizer {

    data class Ready(val jpeg: ByteArray, val width: Int, val height: Int)

    /** Photo prête à envoyer, ou null si elle est illisible (rien n'est envoyé). */
    fun prepare(context: Context, uri: Uri): Ready? = runCatching {
        val cr = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        // Lecture des seules dimensions : decodeStream rend TOUJOURS null dans ce mode
        // (inJustDecodeBounds) ; seuls outWidth / outHeight disent si l'image est lisible.
        val stream = cr.openInputStream(uri) ?: return null
        stream.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val opts = BitmapFactory.Options().apply { inSampleSize = SosPhotos.sampleSize(bounds.outWidth, bounds.outHeight) }
        val decoded = cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) } ?: return null
        // Orientation lue UNIQUEMENT pour redresser l'image ; elle n'est pas transmise.
        val rotation = runCatching {
            cr.openInputStream(uri)?.use {
                when (ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                    ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                    ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                    else -> 0f
                }
            }
        }.getOrNull() ?: 0f
        // 1600 px puis, si la photo dépasse 600 Ko, qualité plus basse puis côté plus court.
        for (side in listOf(SosPhotos.MAX_SIDE) + SosPhotos.FALLBACK_SIDES) {
            val (w, h) = SosPhotos.scaledSize(decoded.width, decoded.height, side)
            val matrix = Matrix().apply {
                postScale(w.toFloat() / decoded.width, h.toFloat() / decoded.height)
                if (rotation != 0f) postRotate(rotation)
            }
            val ready = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
            for (quality in SosPhotos.QUALITIES) {
                val out = ByteArrayOutputStream()
                ready.compress(Bitmap.CompressFormat.JPEG, quality, out)
                val clean = JpegMetadata.strip(out.toByteArray()) ?: return null
                if (JpegMetadata.hasMetadata(clean)) return null
                if (clean.size <= SosPhotos.MAX_BYTES) return Ready(clean, ready.width, ready.height)
            }
        }
        null
    }.getOrNull()
}
