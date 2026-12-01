package fr.controleparental.child.data

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

/**
 * Instance OkHttpClient PARTAGÉE (pool de connexions, threads et cache réutilisés).
 * Évite d'allouer un nouveau client à chaque appel réseau (coûteux, fuite de
 * ressources). Utilisée par SupabaseClient, AuthClient et PairingClient ;
 * [syncClient] (délai court) par PolicyClient, dans la boucle réseau.
 */
object Http {
    /**
     * Client par défaut (SOS, appairage, authentification, collecte) : appel
     * complet borné à 60 s — large, pour qu'un SOS passe même sur un réseau lent,
     * mais sans attente infinie (les délais par défaut ne bornent que chaque étape).
     */
    val client: OkHttpClient = OkHttpClient.Builder()
        .callTimeout(60, TimeUnit.SECONDS)
        .build()

    /**
     * LOT 13a — client de la BOUCLE RÉSEAU de supervision (règles, commandes,
     * demandes) : appel borné à 15 s pour qu'un mauvais réseau ne retienne pas le
     * cycle suivant. Même pool de connexions que [client].
     */
    val syncClient: OkHttpClient = client.newBuilder()
        .callTimeout(15, TimeUnit.SECONDS)
        .build()
}
