package fr.controleparental.child.ui.tabs

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import fr.controleparental.child.R
import fr.controleparental.child.data.MessageAttachments
import fr.controleparental.child.location.JpegMetadata
import fr.controleparental.child.location.SosPhotoSanitizer
import fr.controleparental.child.ui.LocalIdentity
import fr.controleparental.child.ui.components.AvatarPicture
import fr.controleparental.child.ui.components.ChildCard
import fr.controleparental.child.ui.theme.Avatar
import fr.controleparental.child.ui.theme.ChildThemeColors
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal data class SquareCrop(val x: Int, val y: Int, val side: Int) {
    fun encode(source: Bitmap): ByteArray? {
        val square = Bitmap.createBitmap(source, x, y, side, side)
        val out = ByteArrayOutputStream()
        if (!Bitmap.createScaledBitmap(square, 320, 320, true).compress(Bitmap.CompressFormat.JPEG, 85, out)) return null
        return JpegMetadata.strip(out.toByteArray())
    }
}

@Composable
internal fun ProfilePhoto(avatar: Avatar) {
    val identity = LocalIdentity.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var path by rememberSaveable { mutableStateOf<String?>(null) }
    var preview by remember(identity) { mutableStateOf<Bitmap?>(null) }
    var error by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    fun prepare(uri: Uri?, temporary: File? = null) {
        if (uri == null) {
            MessageAttachments.cleanupCaptureFile(temporary)
            return
        }
        busy = true
        scope.launch {
            try {
                preview = withContext(Dispatchers.IO) {
                    SosPhotoSanitizer.prepare(context, uri)?.jpeg?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
                }
                error = preview == null
            } finally {
                MessageAttachments.cleanupCaptureFile(temporary)
                busy = false
            }
        }
    }
    val pickOne = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { prepare(it) }
    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val file = path?.let(::File)
        path = null
        prepare(if (ok && file != null) Uri.fromFile(file) else null, file)
    }
    val shape = if (ChildThemeColors.current.young) CircleShape else MaterialTheme.shapes.large
    val photo = identity?.photo
    val draft = preview
    ChildCard {
        Text(stringResource(R.string.profile_photo), style = MaterialTheme.typography.titleMedium)
        if (draft != null) {
            BackHandler(enabled = !busy) { preview = null }
            Text(stringResource(R.string.profile_drag))
            var zoom by remember(draft) { mutableFloatStateOf(1f) }
            var center by remember(draft) { mutableStateOf(Offset(draft.width / 2f, draft.height / 2f)) }
            val side = (minOf(draft.width, draft.height) / zoom).toInt().coerceAtLeast(1)
            val crop = SquareCrop((center.x - side / 2f).toInt().coerceIn(0, draft.width - side),
                (center.y - side / 2f).toInt().coerceIn(0, draft.height - side), side)
            Canvas(Modifier.size(176.dp).align(Alignment.CenterHorizontally).clip(shape).pointerInput(draft, side) {
                detectDragGestures { change, delta ->
                    change.consume()
                    val point = center - delta * (side.toFloat() / size.width)
                    center = Offset(point.x.coerceIn(side / 2f, draft.width - side / 2f),
                        point.y.coerceIn(side / 2f, draft.height - side / 2f))
                }
            }) {
                drawImage(draft.asImageBitmap(), IntOffset(crop.x, crop.y), IntSize(side, side),
                    IntOffset.Zero, IntSize(size.width.toInt(), size.height.toInt()))
            }
            Slider(zoom, { zoom = it }, valueRange = 1f..4f, enabled = !busy)
            Row {
                TextButton(onClick = { preview = null }, enabled = !busy) { Text(stringResource(R.string.profile_cancel)) }
                Button(onClick = {
                    busy = true
                    scope.launch {
                        try {
                            val jpeg = withContext(Dispatchers.Default) { crop.encode(draft) }
                            error = jpeg == null
                            if (jpeg != null && identity?.sync(jpeg = jpeg) == true) preview = null
                        } finally { busy = false }
                    }
                }, enabled = !busy && identity != null, modifier = Modifier.testTag("profil-confirmer")) {
                    Text(stringResource(R.string.profile_confirm))
                }
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (photo == null) AvatarPicture(avatar)
                else Image(photo.asImageBitmap(), null, Modifier.size(72.dp).clip(shape).testTag("profil-image"))
                Text(stringResource(R.string.profile_private), Modifier.padding(start = 12.dp), style = MaterialTheme.typography.bodyMedium)
            }
            Row {
                TextButton(onClick = {
                    runCatching { pickOne.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
                        .onFailure { error = true }
                }, enabled = !busy && identity != null, modifier = Modifier.testTag("profil-galerie")) {
                    Text(stringResource(R.string.profile_gallery))
                }
                TextButton(onClick = {
                    runCatching {
                        val file = MessageAttachments.newCaptureFile(context)
                        path = file.path
                        takePicture.launch(FileProvider.getUriForFile(context, "${context.packageName}.sosphotos", file))
                    }.onFailure {
                        MessageAttachments.cleanupCaptureFile(path?.let(::File))
                        path = null
                        error = true
                    }
                }, enabled = !busy && identity != null, modifier = Modifier.testTag("profil-appareil")) {
                    Text(stringResource(R.string.profile_camera))
                }
            }
            if (photo != null) Row {
                TextButton(onClick = { preview = photo }, enabled = !busy) { Text(stringResource(R.string.profile_crop)) }
                TextButton(onClick = { scope.launch { identity?.sync(remove = true) } },
                    modifier = Modifier.testTag("profil-retirer")) { Text(stringResource(R.string.profile_remove)) }
            }
        }
        if (busy) LinearProgressIndicator()
        if (error || identity?.failed == true) Text(stringResource(if (error) R.string.profile_unavailable else R.string.profile_failure))
    }
}
