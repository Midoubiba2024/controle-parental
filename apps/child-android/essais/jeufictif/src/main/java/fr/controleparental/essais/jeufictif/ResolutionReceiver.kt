package fr.controleparental.essais.jeufictif

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.net.Inet4Address
import java.net.InetAddress
import kotlin.concurrent.thread

/**
 * Essais du filtre web (LOT 13c) — jamais livré.
 *
 * Résout un nom de domaine COMME UNE APPLI ordinaire (uid d'appli, résolveur d'Android) :
 * le banc ne se contente pas du `ping` du shell (uid 2000) pour juger le filtre.
 *
 *   adb shell am broadcast -f 0x20 -n fr.controleparental.essais.jeufictif/.ResolutionReceiver --es nom example.org
 *
 * Réponse de la diffusion ordonnée : `RESOLU <adresse IPv4>` ou `ECHEC <raison>`.
 */
class ResolutionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val nom = intent.getStringExtra("nom")
        val enCours = goAsync()
        thread(name = "essai-resolution") {
            val debut = System.nanoTime()
            fun duree() = "${(System.nanoTime() - debut) / 1_000_000} ms"
            val (code, texte) = try {
                val adresses = InetAddress.getAllByName(requireNotNull(nom)).filterIsInstance<Inet4Address>()
                if (adresses.isEmpty()) 0 to "ECHEC aucune adresse IPv4 (${duree()})"
                else Activity.RESULT_OK to "RESOLU ${adresses.first().hostAddress}"
            } catch (e: Exception) {
                // Diagnostic (S08.5) : la raison exacte du résolveur d'Android (« No address
                // associated with hostname » = pas de réponse utilisable ou réseau refusé à l'appli,
                // « Try again » = SERVFAIL ou délai…) et la durée. Le préfixe reste « ECHEC <classe> ».
                val raison = generateSequence(e as Throwable?) { it.cause }.mapNotNull { it.message }.joinToString(" / ")
                0 to "ECHEC ${e.javaClass.simpleName} [${raison.ifEmpty { "sans message" }} ; ${duree()}]"
            }
            enCours.setResult(code, texte, null)
            enCours.finish()
        }
    }
}
