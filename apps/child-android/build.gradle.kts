// Build racine — versions des plugins (projet greenfield, AGP 8.13.2 (compileSdk 35) / Kotlin 2.3 pour le distributeur FCM).
plugins {
    id("com.android.application") version "8.13.2" apply false
    id("org.jetbrains.kotlin.android") version "2.3.10" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.3.10" apply false
}
