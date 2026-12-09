package fr.controleparental.child.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * LOT 16 — Profil de l'enfant connu du téléphone (children.age_profile et prénom
 * children.display_name), relu par la synchro existante des réglages (SafetyClient).
 * Sert à choisir l'accueil (jeune enfant ou préado / ado) et à dire « Bonjour Léa ».
 * Rattaché à l'appairage (device_id) : rien d'un autre appairage n'est jamais affiché,
 * et tout est effacé au désenrôlement (Unenrollment).
 */
class ChildProfileStore(context: Context) {

    data class Profile(val ageProfile: String?, val displayName: String?)

    private val prefs: SharedPreferences = run {
        val masterKey = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        EncryptedSharedPreferences.create(
            context,
            "child_profile_secure",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    /** Profil enregistré pour CET appairage ([deviceId]) ; inconnu sinon. */
    fun read(deviceId: String): Profile =
        if (prefs.getString(KEY_DEVICE, null) != deviceId) Profile(null, null)
        else Profile(prefs.getString(KEY_AGE, null), prefs.getString(KEY_NAME, null))

    fun save(deviceId: String, ageProfile: String, displayName: String?) {
        prefs.edit()
            .putString(KEY_DEVICE, deviceId)
            .putString(KEY_AGE, ageProfile)
            .putString(KEY_NAME, displayName)
            .apply()
    }

    fun clear() { prefs.edit().clear().commit() }

    private companion object {
        const val KEY_DEVICE = "device_id"
        const val KEY_AGE = "age_profile"
        const val KEY_NAME = "display_name"
    }
}
