package fr.controleparental.child.ui.model

import fr.controleparental.child.R
import fr.controleparental.child.location.SosDelivery
import fr.controleparental.child.location.SosRealert

/**
 * Phrases de la carte SOS (LOT 14, déplacées telles quelles par le LOT 16) : chaque
 * phrase correspond à un fait confirmé par le serveur — jamais plus.
 */
object SosTexts {
    fun stageRes(stage: SosDelivery.Stage, canNotify: Boolean, advice: SosDelivery.Advice): Int = when (stage) {
        SosDelivery.Stage.UNCONFIRMED -> R.string.sos_stage_checking
        SosDelivery.Stage.RECORDED ->
            if (canNotify && advice == SosDelivery.Advice.NONE) R.string.sos_stage_recorded_sending
            else R.string.sos_stage_recorded
        SosDelivery.Stage.NOTIFIED -> R.string.sos_stage_notified
        SosDelivery.Stage.SEEN -> R.string.sos_stage_seen
        SosDelivery.Stage.HELP_COMING -> R.string.sos_notif_help_title
        SosDelivery.Stage.RESOLVED -> R.string.sos_stage_resolved
    }

    fun adviceRes(advice: SosDelivery.Advice): Int? = when (advice) {
        SosDelivery.Advice.NONE -> null
        SosDelivery.Advice.NO_PARENT_DEVICE -> R.string.sos_advice_no_device
        else -> R.string.sos_advice_call
    }

    /** LOT 24 — phrase après un appui répété sur SOS (jamais « prévenus » sans téléphone de parent abonné). */
    fun repeatRes(notice: SosRealert.Notice): Int = when (notice) {
        SosRealert.Notice.ALERTED_AGAIN -> R.string.sos_repress_alerted
        SosRealert.Notice.ALREADY_ALERTED -> R.string.sos_repress_already
        SosRealert.Notice.COUNTED_ONLY -> R.string.sos_repress_counted
        SosRealert.Notice.UNKNOWN -> R.string.sos_already_sent
    }
}
