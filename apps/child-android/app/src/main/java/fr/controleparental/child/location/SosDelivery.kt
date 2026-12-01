package fr.controleparental.child.location

import org.json.JSONObject
import java.time.OffsetDateTime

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

    /** SOS inconnu du serveur ce délai après l'appui : l'envoi a échoué. */
    const val ABSENT_MEANS_FAILED_AFTER_MS = 15_000L

    /**
     * Suivi de l'état (lecture seule de SON SOS, aucune collecte) jusqu'à ce délai —
     * au-delà de la fenêtre de diffusion de position (15 min) : un parent qui répond
     * « Aide en route » à la 20e minute doit encore atteindre l'enfant. Même durée
     * que la file d'envoi du SOS côté serveur (0041 : 2 h).
     */
    const val FOLLOW_MAX_MS = 2 * 60 * 60_000L

    /**
     * Étapes, de la moins à la plus avancée (l'ordre de déclaration compte).
     * UNCONFIRMED : aucune lecture réussie — on ne dit PAS « enregistré ».
     */
    enum class Stage { UNCONFIRMED, RECORDED, NOTIFIED, SEEN, HELP_COMING, RESOLVED }

    /** Pourquoi on conseille d'appeler (choix du texte). */
    enum class Advice { NONE, NOT_CONFIRMED, NO_PARENT_DEVICE }

    /** Instantané lu sur le serveur. */
    data class Snapshot(
        val status: String,          // active | acked | resolved
        val notified: Boolean,       // notified_at : une notification acceptée par un service de push
        val seen: Boolean,           // seen_at : un parent a eu le SOS sous les yeux
        val acked: Boolean,          // acked_at : un parent a appuyé sur « Aide en route »
        val ended: Boolean,          // ended_at : épisode clos
        /** Au moins un appareil de parent peut recevoir l'alerte ; null = inconnu (serveur ancien). */
        val canNotify: Boolean?,
        val ackShown: Boolean = false, // l'appli a déjà signalé l'affichage de « Aide en route »
        /** Âge du SOS selon l'horloge du SERVEUR (server_time - started_at) ; null = inconnu. */
        val ageMs: Long? = null,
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

    /**
     * Le suivi de ce SOS doit-il continuer ? (pas clos, et dans les [FOLLOW_MAX_MS]).
     * Âge : celui du serveur, sinon le temps écoulé local ([localAgeMs], même
     * démarrage) ; âge inconnu (serveur ancien après un redémarrage) : on ne suit pas.
     */
    fun followable(s: Snapshot, localAgeMs: Long? = null): Boolean {
        if (stage(s) == Stage.RESOLVED) return false
        val age = s.ageMs ?: localAgeMs ?: return false
        return age <= FOLLOW_MAX_MS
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
     * @param elapsedMs temps écoulé depuis l'appui sur le bouton SOS, en temps
     *   monotone (null : inconnu, par ex. après un redémarrage) — l'âge donné par
     *   le serveur est pris en compte s'il est plus grand ;
     * @param unreadableForMs depuis combien de temps l'état est illisible (null :
     *   la dernière lecture a réussi) ;
     * @param previous vue précédente : un conseil d'appel déjà affiché RESTE affiché
     *   tant qu'aucun parent n'a vu le SOS (pas de boutons qui disparaissent pendant
     *   que l'enfant vise ; l'acceptation par un service de push ne prouve rien).
     */
    fun view(last: Snapshot?, elapsedMs: Long?, unreadableForMs: Long?, previous: View? = null): View {
        val stage = last?.let(::stage) ?: Stage.UNCONFIRMED
        // Un parent a vu ou répondu, ou l'épisode est clos : plus de conseil d'appel.
        if (stage == Stage.SEEN || stage == Stage.HELP_COMING || stage == Stage.RESOLVED) {
            return View(stage, Advice.NONE)
        }
        val elapsed = maxOf(elapsedMs ?: 0L, last?.ageMs ?: 0L)
        val waiting = stage == Stage.UNCONFIRMED || stage == Stage.RECORDED
        val advice = when {
            // Aucun appareil de parent abonné : l'alerte ne peut pas sonner chez eux.
            last?.canNotify == false && stage == Stage.RECORDED -> Advice.NO_PARENT_DEVICE
            waiting && elapsed >= ADVISE_UNSENT_AFTER_MS -> Advice.NOT_CONFIRMED
            stage == Stage.NOTIFIED && elapsed >= ADVISE_UNSEEN_AFTER_MS -> Advice.NOT_CONFIRMED
            unreadableForMs != null && unreadableForMs >= ADVISE_UNREADABLE_AFTER_MS -> Advice.NOT_CONFIRMED
            // Conseil déjà affiché : il reste (sous sa forme générale — « aucun appareil »
            // peut être devenu faux si l'alerte est partie depuis).
            previous != null && previous.adviseCall -> Advice.NOT_CONFIRMED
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
     * Code d'erreur de SupabaseClient → la RPC du SOS n'existe pas sur ce serveur
     * (migration pas encore appliquée) ? Comparaison par le PRÉFIXE de statut
     * `http_404` : `http_404` (format de ce lot) comme `http_404:PGRST202` (format
     * `http_<statut>:<code>` du LOT 13d). Jamais `refresh_…`, `http_0` (réseau) ni
     * un autre statut.
     */
    fun rpcMissing(errorCode: String): Boolean =
        errorCode == "http_404" || errorCode.startsWith("http_404:")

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
        fun instantMs(key: String): Long? = if (!set(key)) null else
            runCatching { OffsetDateTime.parse(o.getString(key)).toInstant().toEpochMilli() }.getOrNull()
        val started = instantMs("started_at")
        val serverNow = instantMs("server_time")
        return Read.Ok(
            Snapshot(
                status = status,
                notified = set("notified_at"),
                seen = set("seen_at"),
                acked = set("acked_at"),
                ended = set("ended_at"),
                canNotify = if (set("can_notify")) o.optBoolean("can_notify") else null,
                ackShown = set("ack_shown_at"),
                ageMs = if (started != null && serverNow != null) (serverNow - started).coerceAtLeast(0L) else null,
            ),
        )
    }
}
