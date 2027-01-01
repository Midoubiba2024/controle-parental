// LOT 13c — « Robot » des essais sur émulateur : l'œil du banc d'essai. JAMAIS livré.
// L'appli elle-même est vide ; son code de test (androidTest, UI Automator) lit ce qui
// est affiché à l'écran, toutes fenêtres confondues (y compris l'écran de pause).
// UI Automator reste ainsi cantonné au code de test : l'app enfant n'a et n'aura
// aucun service d'accessibilité (règle non négociable n° 1).
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

android {
    namespace = "fr.controleparental.essais.robot"
    compileSdk = 35

    defaultConfig {
        applicationId = "fr.controleparental.essais.robot"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "essais"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
}
