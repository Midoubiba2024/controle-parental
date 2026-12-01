// LOT 13c — « Jeu fictif » : appli auxiliaire des essais sur émulateur. JAMAIS livrée.
// Elle sert de cible aux règles (bloquer, limiter) et publie, à la demande du banc
// d'essai, une notification au texte choisi (essai de l'analyse de bien-être).
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "fr.controleparental.essais.jeufictif"
    compileSdk = 35

    defaultConfig {
        applicationId = "fr.controleparental.essais.jeufictif"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "essais"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
