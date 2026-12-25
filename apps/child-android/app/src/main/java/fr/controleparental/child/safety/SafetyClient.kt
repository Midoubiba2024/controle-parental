package fr.controleparental.child.safety

import fr.controleparental.child.data.BatchRows
import fr.controleparental.child.data.SupabaseClient
import fr.controleparental.child.data.SupervisionStore
import fr.controleparental.child.service.Unenrollment
import org.json.JSONArray
import org.json.JSONObject

/**
 * LOT 6 — Couche d'accès Supabase pour le bien-être/sécurité ado (PostgREST, sous
 * la session de l'appareil enfant). Synchronise la CONFIG (consentement, profil,
 * pause), remonte les SIGNAUX de métadonnées, et lit les propres signaux de l'ado
 * (visibilité mutuelle K6). La pause de confidentialité (K8) et l'ÉTAT de l'analyse
 * s'écrivent dans une file à part ([SafetyPauses], LOT 36).
 *
 * 🔴 LIGNE ROUGE (docs/11-LOT6-BIEN-ETRE.md) : les charges utiles ne contiennent
 * QUE des métadonnées — catégorie, gravité, app source, compteur, heure. JAMAIS le
 * texte analysé, un extrait, ou un contenu. Aucune méthode de ce client n'accepte
 * ni ne transporte de texte de notification.
 */
class SafetyClient(private val store: SupervisionStore) {

    private val client = SupabaseClient(store)

    /**
     * Synchronise la config d'analyse et la met en cache. Renvoie la [SafetyConfig]
     * à jour, ou null si TOUTES les requêtes échouent (réseau) — l'appelant conserve
     * alors le cache.
     *
     * 🔒 Robustesse (retour de revue #1) : chaque champ du cache n'est mis à jour
     * QUE si SA requête a réussi. En cas d'échec PARTIEL (ex. seule `privacy_pauses`
     * échoue), on CONSERVE la valeur précédente de `pauseActive` — défaut protecteur
     * K8 : ne jamais relancer l'analyse pendant une pause qu'on n'a pas pu confirmer
     * close. `lastSyncAt` (qui lève `neverSynced`) n'avance que si les GARDES
     * (consentement + profil) sont connues de façon fiable.
     */
    /**
     * [onProfile] (LOT 16) : profil d'âge et prénom de l'enfant relus au passage, pour
     * l'interface (accueil jeune enfant, « Bonjour Léa ») — rattachés à l'appairage
     * [deviceId] courant, jamais appelé pour un appairage remplacé entre-temps.
     */
    suspend fun syncSettings(
        cache: SafetyCache,
        onProfile: (deviceId: String, ageProfile: String, displayName: String?) -> Unit = { _, _, _ -> },
    ): SafetyConfig? {
        val e = store.load() ?: return null
        val cid = e.childId
        // Enrôlement capturé AVANT le réseau : le cache n'est écrit que s'il est
        // toujours le courant (même verrou que le démontage — LOT 12b).
        val deviceId = e.deviceId
        // Repère de la pause AVANT le réseau : un geste de l'ado pendant la relecture prime.
        val pauseVersion = PrivacyPauseState.version()

        val settingsRes = client.get("safety_settings", "child_id=eq.$cid&select=analysis_enabled,mutual_visibility")
        val childRes = client.get("children", "id=eq.$cid&select=age_profile,display_name")
        val pauseRes = client.get("privacy_pauses", "child_id=eq.$cid&ended_at=is.null&select=id&limit=1")

        val settingsOk = settingsRes is SupabaseClient.GetResult.Ok
        val childOk = childRes is SupabaseClient.GetResult.Ok
        val pauseOk = pauseRes is SupabaseClient.GetResult.Ok
        if (!settingsOk && !childOk && !pauseOk) return null

        return Unenrollment.ifStillEnrolled(deviceId) {
            if (settingsRes is SupabaseClient.GetResult.Ok) {
                // Absence de ligne = jamais configuré ⇒ défauts (analyse OFF — privacy by default).
                val row = firstOf(settingsRes.body)
                cache.analysisEnabled = row?.optBoolean("analysis_enabled", false) ?: false
                cache.mutualVisibility = row?.optBoolean("mutual_visibility", true) ?: true
            }
            if (childRes is SupabaseClient.GetResult.Ok) {
                val row = firstOf(childRes.body)
                val profile = row?.optString("age_profile", "young_child") ?: "young_child"
                cache.teenProfile = profile == "preteen" || profile == "teen"
                if (row != null) {
                    val name = if (row.isNull("display_name")) null else row.optString("display_name").trim().takeIf { it.isNotEmpty() }
                    runCatching { onProfile(deviceId, profile, name) }
                }
            }
            if (pauseRes is SupabaseClient.GetResult.Ok && PrivacyPauseState.unchangedSince(pauseVersion)) {
                cache.pauseActive = bodyArray(pauseRes.body).length() > 0
            }
            // "Synchronisé" (neverSynced=false) et rattaché à CET enrôlement seulement
            // si les gardes (consentement + profil) sont connues.
            if (settingsOk && childOk) {
                cache.lastSyncAt = System.currentTimeMillis()
                cache.syncedDeviceId = deviceId
            }
            cache.toConfig()
        }
    }

    /**
     * Visibilité mutuelle (K6) : les propres signaux de l'ado (métadonnées), pour
     * affichage lecture seule dans « mes données ». Catégorie + gravité + heure —
     * jamais de contenu (il n'existe pas en base).
     */
    suspend fun fetchMySignals(limit: Int = 20): List<MySignal> {
        val e = store.load() ?: return emptyList()
        val res = client.get(
            "safety_signals",
            "child_id=eq.${e.childId}&select=category,severity,occurred_at&order=occurred_at.desc&limit=$limit",
        )
        val arr = (res as? SupabaseClient.GetResult.Ok)?.let { bodyArray(it.body) } ?: return emptyList()
        val out = ArrayList<MySignal>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            out.add(MySignal(o.optString("category"), o.optString("severity"), o.optString("occurred_at")))
        }
        return out
    }

    /**
     * Remonte des SIGNAUX de métadonnées (une ligne par signal). AUCUN contenu.
     * [sourceApp] est un nom de paquet/libellé (métadonnée d'origine).
     */
    suspend fun reportSignals(signals: List<SafetySignal>, sourceApp: String?): Boolean {
        if (signals.isEmpty()) return true
        val e = store.load() ?: return false
        val occurredAt = nowIso()
        // source_app null reste une clé PRÉSENTE : lot homogène exigé par PostgREST (PGRST102).
        val base = BatchRows.base(e.familyId, e.childId, e.deviceId)
        val arr = BatchRows.toJsonArray(
            signals.map {
                BatchRows.safetySignal(base, it.category.wire, it.severity.wire, it.matchCount, occurredAt, sourceApp)
            },
        )
        return client.upsert("safety_signals", arr) is SupabaseClient.Result.Ok
    }

    /** Signal de l'ado (métadonnées seulement) pour la visibilité mutuelle. */
    data class MySignal(val category: String, val severity: String, val occurredAtIso: String)

    // --- Helpers ------------------------------------------------------------
    private fun bodyArray(body: String): JSONArray = runCatching { JSONArray(body) }.getOrDefault(JSONArray())

    private fun firstOf(body: String): JSONObject? {
        val a = bodyArray(body)
        return if (a.length() > 0) a.optJSONObject(0) else null
    }

    private fun nowIso(): String = java.time.Instant.now().toString()
}
