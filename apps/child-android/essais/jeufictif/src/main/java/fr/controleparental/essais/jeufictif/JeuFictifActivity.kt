package fr.controleparental.essais.jeufictif

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.view.Gravity
import android.widget.TextView

/**
 * « Jeu fictif » des essais sur émulateur (LOT 13c) — jamais livré.
 *
 * 1. Affiche un écran reconnaissable : c'est l'appli que les règles du parent
 *    bloquent ou limitent pendant les essais.
 * 2. Si l'intention de lancement porte `titre` / `texte`, publie une notification
 *    avec ce contenu (essai de l'analyse de bien-être) :
 *      adb shell am start -n <paquet>/fr.controleparental.essais.jeufictif.JeuFictifActivity \
 *          --es titre "Camille" --es texte "…" --ei numero 7
 *    `--ez annuler true --ei numero 7` retire la notification.
 * 3. `--ez gps true` : tant que le jeu est ouvert, il demande le GPS (simulé par
 *    `adb emu geo fix`). Les positions ne sont pas utilisées : cela garde seulement le
 *    GPS de l'émulateur allumé, comme le ferait une appli de cartes, pour que le service
 *    de zones d'Android puisse voir le téléphone entrer et sortir d'une zone.
 */
class JeuFictifActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(
            TextView(this).apply {
                text = "${applicationInfo.loadLabel(packageManager)} — partie en cours"
                textSize = 28f
                gravity = Gravity.CENTER
            },
        )
        traiter(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        traiter(intent)
    }

    private var ecouteGps: LocationListener? = null

    override fun onDestroy() {
        ecouteGps?.let { (getSystemService(LOCATION_SERVICE) as LocationManager).removeUpdates(it) }
        ecouteGps = null
        super.onDestroy()
    }

    @SuppressLint("MissingPermission") // accordée par le banc (pm grant) avant l'appel
    private fun garderGpsActif() {
        if (ecouteGps != null) return
        val ecoute = LocationListener { }
        runCatching {
            (getSystemService(LOCATION_SERVICE) as LocationManager)
                .requestLocationUpdates(LocationManager.GPS_PROVIDER, 1_000L, 0f, ecoute, mainLooper)
            ecouteGps = ecoute
        }
    }

    private fun traiter(intent: Intent?) {
        if (intent == null) return
        if (intent.getBooleanExtra("gps", false)) garderGpsActif()
        val gestionnaire = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        val numero = intent.getIntExtra("numero", 1)
        if (intent.getBooleanExtra("annuler", false)) {
            gestionnaire.cancel(numero)
            return
        }
        val texte = intent.getStringExtra("texte") ?: return
        val titre = intent.getStringExtra("titre") ?: "Jeu fictif"
        gestionnaire.createNotificationChannel(
            NotificationChannel(CANAL, "Messages du jeu fictif", NotificationManager.IMPORTANCE_DEFAULT),
        )
        val notification = Notification.Builder(this, CANAL)
            .setContentTitle(titre)
            .setContentText(texte)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .build()
        gestionnaire.notify(numero, notification)
    }

    private companion object {
        const val CANAL = "messages_jeu_fictif"
    }
}
