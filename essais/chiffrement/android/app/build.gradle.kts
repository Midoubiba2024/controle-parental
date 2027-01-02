plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val preuveVersionCode: Int = (project.findProperty("preuveVersionCode") as String?)?.toIntOrNull() ?: 1

android {
    namespace = "fr.controleparental.preuve.chiffrement"
    compileSdk = 35

    defaultConfig {
        applicationId = "fr.controleparental.preuve.chiffrement"
        minSdk = 26
        targetSdk = 35
        versionCode = preuveVersionCode
        versionName = "1.0-preuve-v$preuveVersionCode"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    sourceSets {
        getByName("main") {
            java.srcDirs("src/main/java", "src/solutionA/java", "src/solutionB/java")
        }
        getByName("androidTest") {
            assets.srcDirs("../../vecteurs")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        unitTests {
            all {
                it.testLogging {
                    events("passed", "failed", "skipped")
                    exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
                }
            }
        }
    }
}

dependencies {
    // Solution A : bibliothèque HPKE maintenue (Google Tink, déjà présente dans apps/child-android).
    implementation("com.google.crypto.tink:tink-android:1.17.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")

    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("junit:junit:4.13.2")
}
