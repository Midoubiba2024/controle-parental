package fr.controleparental.child.data

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.CallLog
import android.telephony.PhoneNumberUtils
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import fr.controleparental.child.Config

/**
 * Journal d'appels — MÉTADONNÉES UNIQUEMENT : type d'appel, date, durée, numéro.
 *
 * LIGNE ROUGE (docs/02-CONFORMITE.md) : jamais le contenu, jamais d'enregistrement,
 * jamais le nom du contact ni le carnet d'adresses.
 *
 * LOT 38 (docs/26-APPELS-ACCORD.md) : rien n'est lu sans l'accord de l'enfant. Les trois
 * conditions de [isEnabledAndGranted] sont relues avant CHAQUE lecture. Un appel d'urgence ou
 * d'aide est écarté ici, à la source : rien n'en est gardé.
 */
class CallLogCollector(
    private val context: Context,
    private val sharing: () -> CallSharing?,
    private val enabled: Boolean = Config.featureCallLog,
) : CallLogSource {

    /** Un appel à envoyer. [number] null = numéro masqué. */
    data class CallRow(
        val direction: String,      // incoming/outgoing/missed/rejected/blocked
        val number: String?,
        val durationMs: Long,
        val occurredAt: Long,       // epoch ms
    ) {
        /** Jamais le numéro dans un journal ou un message d'erreur. */
        override fun toString(): String = "CallRow($direction)"
    }

    /** Ligne [id] du journal ; [call] null = appel d'urgence ou d'aide, dont on ne garde rien. */
    data class Entry(val id: Long, val call: CallRow?)

    override fun isEnabledAndGranted(): Boolean =
        enabled && sharing() != null && ContextCompat.checkSelfPermission(
            context, Manifest.permission.READ_CALL_LOG,
        ) == PackageManager.PERMISSION_GRANTED

    override fun lastId(): Long? {
        if (!isEnabledAndGranted()) return null
        val newest = CallLog.Calls.CONTENT_URI.buildUpon()
            .appendQueryParameter(CallLog.Calls.LIMIT_PARAM_KEY, "1").build()
        return runCatching {
            context.contentResolver
                .query(newest, arrayOf(CallLog.Calls._ID), null, null, "${CallLog.Calls._ID} DESC")
                ?.use { c -> if (c.moveToFirst()) c.getLong(0) else 0L }
        }.getOrNull()
    }

    override fun after(id: Long): List<Entry>? {
        if (!isEnabledAndGranted()) return null
        return runCatching {
            // CONFORMITÉ (ligne rouge) : on ne lit PAS CACHED_NAME (nom du contact en clair).
            val columns = arrayOf(
                CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.NUMBER_PRESENTATION,
                CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION,
            )
            context.contentResolver.query(
                CallLog.Calls.CONTENT_URI, columns,
                "${CallLog.Calls._ID} > ?", arrayOf(id.toString()), "${CallLog.Calls._ID} ASC",
            )?.use { c ->
                buildList {
                    while (c.moveToNext()) {
                        add(
                            entry(
                                id = c.getLong(0),
                                number = c.getString(1),
                                presentation = if (c.isNull(2)) CounterpartyNumber.PRESENTATION_NOT_READ else c.getInt(2),
                                type = c.getInt(3),
                                date = c.getLong(4),
                                durationSec = c.getLong(5),
                                isEmergency = ::isEmergency,
                            ),
                        )
                    }
                }
            }
        }.getOrNull()
    }

    /** Numéro d'urgence reconnu par Android (pays et opérateur du téléphone), en plus de la liste. */
    private fun isEmergency(number: String): Boolean = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            (context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager).isEmergencyNumber(number)
        } else {
            @Suppress("DEPRECATION")
            PhoneNumberUtils.isEmergencyNumber(number)
        }
    }.getOrDefault(false)

    companion object {
        /** Une ligne du journal, prête à partir ou écartée. PUR (CallLogEntryTest). */
        internal fun entry(
            id: Long, number: String?, presentation: Int, type: Int, date: Long, durationSec: Long,
            isEmergency: (String) -> Boolean,
        ): Entry {
            // Jugé sur le numéro BRUT, avant l'anonymat : un numéro d'urgence masqué est écarté aussi.
            val normalized = ProtectedNumbers.normalize(number)
            if (ProtectedNumbers.isProtected(number) || (normalized != null && isEmergency(normalized))) return Entry(id, null)
            return Entry(id, CallRow(directionOf(type), CounterpartyNumber.toSend(number, presentation), durationSec * 1000, date))
        }

        private fun directionOf(type: Int): String = when (type) {
            CallLog.Calls.INCOMING_TYPE -> "incoming"
            CallLog.Calls.OUTGOING_TYPE -> "outgoing"
            CallLog.Calls.MISSED_TYPE -> "missed"
            CallLog.Calls.REJECTED_TYPE -> "rejected"
            CallLog.Calls.BLOCKED_TYPE -> "blocked"
            else -> "incoming"
        }
    }
}
