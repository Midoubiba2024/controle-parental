package fr.controleparental.child.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.runtime.*
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.SupervisionService
import fr.controleparental.child.ui.theme.Avatar
import fr.controleparental.child.ui.theme.Look
import java.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal val LocalIdentity = compositionLocalOf<FamilyIdentity?> { null }

/** Une session d'écran par appairage. La photo ne va jamais dans les préférences. */
internal class FamilyIdentity(
    private val context: Context,
    private val ids: SupervisionStore.Ids,
    private val applyStyle: (Look, Avatar) -> Unit,
) {
    var photo by mutableStateOf<Bitmap?>(null)
        private set
    var failed by mutableStateOf(false)
    private var revision: String? = null
    private val lock = Mutex()
    private val client by lazy { SupabaseClient(SupervisionStore(context)) }

    suspend fun sync(
        color: Look? = null, avatar: Avatar? = null, jpeg: ByteArray? = null, remove: Boolean = false,
    ): Boolean = lock.withLock {
        val writing = color != null || avatar != null || jpeg != null || remove
        try {
            val result = withContext(Dispatchers.IO) {
                check(SupervisionStore.current.value == ids)
                check(SupervisionService.supervisionVisible(context, fresh = true))
                val args = JSONObject().put("p_child", ids.childId).put("p_known", revision)
                    .put("p_color", color?.name).put("p_avatar", avatar?.name)
                    .put("p_remove", remove).put("p_jpeg_base64", jpeg?.let { Base64.getEncoder().encodeToString(it) })
                val row = JSONObject((client.rpc("child_identity", args) as SupabaseClient.GetResult.Ok).body)
                if (row.optBoolean("unchanged")) return@withContext null
                check(row.getString("child_id") == ids.childId)
                val image = if (row.isNull("jpeg_base64")) null else {
                    val bytes = Base64.getDecoder().decode(row.getString("jpeg_base64"))
                    checkNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
                }
                row to image
            }
            if (SupervisionStore.current.value != ids) return@withLock false
            if (result != null) {
                val (row, image) = result
                applyStyle(Look.valueOf(row.getString("color")), Avatar.valueOf(row.getString("avatar")))
                photo = image
                revision = row.getString("revision")
            }
            if (writing) failed = false
            true
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            if (writing) failed = true
            false
        }
    }
}
