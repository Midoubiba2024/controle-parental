plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "fr.controleparental.preuve.taille.solutiona"
    compileSdk = 35
    defaultConfig {
        applicationId = "fr.controleparental.preuve.taille.solutiona"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }
    buildTypes {
        release { isMinifyEnabled = false }
    }
    sourceSets {
        getByName("main") {
            java.srcDirs("src/main/java", "../app/src/solutionA/java")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("com.google.crypto.tink:tink-android:1.17.0")
}
