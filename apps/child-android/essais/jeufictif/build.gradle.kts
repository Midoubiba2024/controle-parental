// LOT 13c — « Jeu fictif » : appli auxiliaire des essais sur émulateur. JAMAIS livrée.
// Elle sert de cible aux règles (bloquer, limiter) et publie, à la demande du banc
// d'essai, une notification au texte choisi (essai de l'analyse de bien-être).
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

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

    // Deux applis distinctes à partir du même code : le « Jeu fictif » (règles bloquer,
    // pause, plages horaires) et la « Vidéo fictive » (limite de temps, données d'avant
    // l'appairage), pour que les compteurs de temps d'écran ne se mélangent pas.
    flavorDimensions += "role"
    productFlavors {
        create("jeu") {
            dimension = "role"
            manifestPlaceholders["nomAppli"] = "Jeu fictif"
            manifestPlaceholders["categorieAppli"] = "game"
        }
        create("video") {
            dimension = "role"
            applicationIdSuffix = ".video"
            manifestPlaceholders["nomAppli"] = "Vidéo fictive"
            manifestPlaceholders["categorieAppli"] = "video"
        }
        create("ancienne") {
            dimension = "role"
            applicationId = "fr.controleparental.child"
            manifestPlaceholders["nomAppli"] = "Ancienne supervision (essai)"
            manifestPlaceholders["categorieAppli"] = "productivity"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
