package fr.controleparental.child.e2e

import android.util.Log
import fr.controleparental.child.filter.FilterTestHooks
import java.io.IOException
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * LOT 23 — Crochets du TÉLÉPHONE VIRTUEL dans le filtre. VARIANTE « e2e » SEULEMENT
 * (app/src/e2e/, jamais livrée ; garde-fous-apk.mjs vérifie qu'aucun APK livré ne
 * contient ce paquet). Pilotés par [RecepteurEssaiFiltre] depuis `adb shell am broadcast`.
 *
 *   * amont muet : toutes les requêtes amont partent vers 192.0.2.1 (TEST-NET-1,
 *     RFC 5737 : adresse réservée à la documentation, jamais routée — aucune réponse) ;
 *   * erreurs de lecture : les N prochaines lectures du tunnel lèvent une IOException ;
 *   * gel : la boucle de lecture se fige (90 s au plus) sans sortir, comme un fil bloqué.
 */
object CrochetsFiltreEssai : FilterTestHooks {

    private const val TAG = "FiltreDnsEssai"
    private val MUET: List<InetAddress> = listOf(InetAddress.getByAddress(byteArrayOf(192.toByte(), 0, 2, 1)))
    private const val GEL_MAX_MS = 90_000L

    @Volatile var amontMuet = false
    private val erreurs = AtomicInteger(0)
    private val gel = AtomicBoolean(false)

    override fun upstreamOverride(): List<InetAddress>? = if (amontMuet) MUET else null

    override fun beforeRead(generation: Int) {
        if (erreurs.getAndUpdate { if (it > 0) it - 1 else 0 } > 0) {
            Log.w(TAG, "tunnel $generation : erreur de lecture SIMULÉE (essai)")
            throw IOException("erreur de lecture simulée (essai)")
        }
        if (gel.compareAndSet(true, false)) {
            Log.w(TAG, "tunnel $generation : boucle de lecture FIGÉE (essai, $GEL_MAX_MS ms au plus)")
            Thread.sleep(GEL_MAX_MS)
            Log.i(TAG, "tunnel $generation : fin du gel simulé")
        }
    }

    fun erreursDeLecture(n: Int) = erreurs.set(n.coerceIn(0, 1_000))

    fun figerLecture() = gel.set(true)

    @Volatile var mesure: MesureRetour? = null

    override fun onRuleBlocked(rule: String) {
        mesure?.blocage(rule)
    }

    fun remettreAZero() {
        mesure?.fermer()
        mesure = null
        amontMuet = false
        erreurs.set(0)
        gel.set(false)
    }
}
