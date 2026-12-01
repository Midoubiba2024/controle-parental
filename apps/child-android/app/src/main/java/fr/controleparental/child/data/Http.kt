package fr.controleparental.child.data

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

/**
 * Instance OkHttpClient PARTAGÉE (pool de connexions, threads et cache réutilisés).
 * Évite d'allouer un nouveau client à chaque appel réseau (coûteux, fuite de
 * ressources). Utilisée par SupabaseClient, AuthClient et PairingClient.
 */
object Http {
    /**
     * LOT 13a : durée maximale d'un appel complet (connexion + envoi + réponse).
     * Sans elle, un réseau qui « traîne » pouvait bloquer une synchro plusieurs
     * minutes (les délais par défaut ne bornent que chaque étape).
     */
    val client: OkHttpClient = OkHttpClient.Builder()
        .callTimeout(15, TimeUnit.SECONDS)
        .build()
}
