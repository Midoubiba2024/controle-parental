package fr.controleparental.child.location

import org.json.JSONObject

/**
 * LOT 14 — État VRAI d'un SOS, tel que le serveur le connaît (RPC
 * `sos_delivery_state`, migration 0043). L'appli n'affiche JAMAIS « tes parents
 * sont prévenus » d'office : chaque étape correspond à un fait posé par le
 * serveur ou par un parent, que l'appareil ne peut pas écrire lui-même.
 *
 * Logique PURE (aucune dépendance Android) : testée en JVM (SosDeliveryTest).
 * Les durées sont mesurées en temps ÉCOULÉ (monotone, [BootClock]), jamais avec
 * l'horloge murale.
 */
object SosDelivery {

    /** Sans confirmation d'envoi au bout de ce délai : conseiller d'appeler. */
    const val ADVISE_UNSENT_AFTER_MS = 45_000L

    /** Alerte partie mais ni vue ni « aide en route » au bout de ce délai : conseiller d'appeler. */
    const val ADVISE_UNSEEN_AFTER_MS = 120_000L

    /** État illisible (réseau) depuis ce délai : conseiller d'appeler. */
    const val ADVISE_UNREADABLE_AFTER_MS = 45_000L

    /** Étapes, de la moins à la plus avancée (l'ordre de déclaration compte). */
    enum class Stage { RECORDED, NOTIFIED, SEEN, HELP_COMING, RESOLVED }

    /** Pourquoi on conseille d'appeler (choix du texte). */
    enum class Advice { NONE, NOT_CONFIRMED, NO_PARENT_DEVICE }

    /** Instantané lu sur le serveur. */
    data class Snapshot(
        val status: String,          // active | acked | resolved
        val notified: Boolean,       // notified_at : une notification acceptée par un service de push
        val seen: Boolean,           // seen_at : un parent a eu le SOS sous les yeux
        val acked: Boolean,          // acked_at : un parent a appuyé sur « Aide en route »
        val ended: Boolean,          // ended_at : épisode clos
        val canNotify: Boolean,      // au moins un appareil de parent peut recevoir l'alerte
        val ackShown: Boolean = false, // l'appli a déjà signalé l'affichage de « Aide en route »
    )

    /** Résultat d'une lecture. */
    sealed interface Read {
        data class Ok(val snapshot: Snapshot) : Read
        /** Le serveur ne connaît pas ce SOS (jamais créé, ou plus visible). */
        data object Absent : Read
        /** Réseau ou réponse illisible : on ne sait pas. */
        data object Error : Read
    }

    data class View(val stage: Stage, val advice: Advice) {
        val adviseCall: Boolean get() = advice != Advice.NONE
    }

    /** Étape la plus avancée attestée par [s]. Clos > aide en route > vu > envoyé > enregistré. */
    fun stage(s: Snapshot): Stage = when {
        s.ended || s.status == "resolved" -> Stage.RESOLVED
        s.acked || s.status == "acked" -> Stage.HELP_COMING
        s.seen -> Stage.SEEN
        s.notified -> Stage.NOTIFIED
        else -> Stage.RECORDED
    }

    /**
     * Ce qu'il faut afficher.
     * @param last dernier instantané lu avec succès (null : aucune lecture réussie) ;
     * @param elapsedMs temps écoulé depuis l'appui sur le bouton SOS ;
     * @param unreadableForMs depuis combien de temps l'état est illisible (null :
     *   la dernière lecture a réussi).
     */
    fun view(last: Snapshot?, elapsedMs: Long, unreadableForMs: Long?): View {
        val stage = last?.let(::stage) ?: Stage.RECORDED
        // Un parent a vu ou répondu, ou l'épisode est clos : plus de conseil d'appel.
        if (stage == Stage.SEEN || stage == Stage.HELP_COMING || stage == Stage.RESOLVED) {
            return View(stage, Advice.NONE)
        }
        val advice = when {
            // Aucun appareil de parent abonné : l'alerte ne peut pas sonner chez eux.
            last != null && !last.canNotify && stage == Stage.RECORDED -> Advice.NO_PARENT_DEVICE
            stage == Stage.RECORDED && elapsedMs >= ADVISE_UNSENT_AFTER_MS -> Advice.NOT_CONFIRMED
            stage == Stage.NOTIFIED && elapsedMs >= ADVISE_UNSEEN_AFTER_MS -> Advice.NOT_CONFIRMED
            unreadableForMs != null && unreadableForMs >= ADVISE_UNREADABLE_AFTER_MS -> Advice.NOT_CONFIRMED
            else -> Advice.NONE
        }
        return View(stage, advice)
    }

    /** Pour le choix du SOS à diffuser ([SosChoice]) : un SOS clos ou inconnu n'est plus diffusé. */
    fun rowState(read: Read): SosChoice.RowState = when (read) {
        is Read.Ok -> if (stage(read.snapshot) == Stage.RESOLVED) SosChoice.RowState.ABSENT else SosChoice.RowState.PRESENT
        Read.Absent -> SosChoice.RowState.ABSENT
        Read.Error -> SosChoice.RowState.ERROR
    }

    /**
     * Réponse de la RPC `sos_delivery_state` → [Read]. `{"error": …}` = SOS
     * inconnu du serveur ; tout autre contenu inattendu = erreur (on ne sait pas).
     */
    fun parse(body: String?): Read {
        if (body.isNullOrBlank()) return Read.Error
        val o = try { JSONObject(body) } catch (_: Exception) { return Read.Error }
        if (o.has("error")) {
            return when (o.optString("error")) {
                "not_found", "forbidden" -> Read.Absent
                else -> Read.Error
            }
        }
        val status = o.optString("status")
        if (status !in setOf("active", "acked", "resolved")) return Read.Error
        fun set(key: String) = o.has(key) && !o.isNull(key)
        return Read.Ok(
            Snapshot(
                status = status,
                notified = set("notified_at"),
                seen = set("seen_at"),
                acked = set("acked_at"),
                ended = set("ended_at"),
                canNotify = o.optBoolean("can_notify", false),
                ackShown = set("ack_shown_at"),
            ),
        )
    }
}
