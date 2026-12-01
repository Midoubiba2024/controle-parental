package fr.controleparental.essais.jeufictif

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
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

    private fun traiter(intent: Intent?) {
        if (intent == null) return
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
