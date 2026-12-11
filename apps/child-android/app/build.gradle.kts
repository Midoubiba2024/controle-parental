import java.time.OffsetDateTime

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// URL + clé publiable Supabase injectées dans BuildConfig.
// Surchargables via -PsupabaseUrl=... -PsupabaseAnonKey=... ou gradle.properties.
val supabaseUrl: String = (project.findProperty("supabaseUrl") as String?)
    ?: "https://xjfuaszukuumqxgzitzq.supabase.co"
val supabaseAnonKey: String = (project.findProperty("supabaseAnonKey") as String?)
    ?: "sb_publishable_BJow0lDQQdmoiiDE1JUXYg_9Dw_DnBI"

// --- LOT 18 — Mises à jour automatiques (docs/22-MISES-A-JOUR-AUTO.md) ----------
// Manifeste de la dernière version validée, lu chaque minute par le téléphone.
// Production : fichier joint à la Release GitHub à étiquette FIXE « app-enfant »
// (publiée par .github/workflows/publier-app-enfant.yml). Variante d'essai : serveur
// local de l'émulateur (-PupdateManifestUrl=http://10.0.2.2:…/latest.json) ; le HTTP
// en clair n'est accepté que pour une adresse en http:// (seule la variante e2e le
// permet, par sa configuration réseau).
val updateManifestUrl: String = (project.findProperty("updateManifestUrl") as String?)?.takeIf { it.isNotBlank() }
    ?: "https://github.com/Midoubiba2024/controle-parental/releases/download/app-enfant/latest.json"
val updateAllowCleartext: Boolean = updateManifestUrl.startsWith("http://")

// --- LOT 8a — Signature release STABLE (sideload familial) -------------------
// Une mise à jour installée par-dessus doit être signée avec la MÊME clé, sinon
// Android refuse l'installation. Le keystore n'est JAMAIS commité : il est fourni
// par l'environnement (secrets GitHub en CI, variables locales sinon). Si l'une des
// 4 valeurs manque, aucune signature release n'est configurée (APK debug seulement).
// Voir docs/10-INSTALLATION.md §0.
fun signingValue(name: String): String? =
    ((project.findProperty(name) as String?) ?: System.getenv(name))?.takeIf { it.isNotBlank() }

val releaseKeystorePath: String? = signingValue("ANDROID_KEYSTORE_PATH")
val releaseKeystorePassword: String? = signingValue("ANDROID_KEYSTORE_PASSWORD")
val releaseKeyAlias: String? = signingValue("ANDROID_KEY_ALIAS")
val releaseKeyPassword: String? = signingValue("ANDROID_KEY_PASSWORD")
val hasReleaseSigning: Boolean = releaseKeystorePath != null && file(releaseKeystorePath).exists() &&
    releaseKeystorePassword != null && releaseKeyAlias != null && releaseKeyPassword != null

// versionCode croissant obligatoire pour installer une mise à jour par-dessus :
// le CI passe -PversionCode=<numéro de run>. Défaut 1 en local.
val appVersionCode: Int = (project.findProperty("versionCode") as String?)?.toIntOrNull() ?: 1
// versionName visible dans Réglages → Applications : « 0.1.0 (build N) ». Sur un
// tag v*, le CI passe -PversionName=<tag sans le v>.
val appVersionName: String = (project.findProperty("versionName") as String?)?.takeIf { it.isNotBlank() } ?: "0.1.0"
// LOT 24 — date d'édition, FIGÉE à la compilation et reproductible : -PbuildTime=<ISO>, sinon
// en CI (GitHub Actions) l'heure du commit construit, convertie en UTC ; en local : vide
// (« version de développement », pas de date). Affichée « Version 301 · éditée le … »
// et portée par versionName (« 0.1.0 (build 301, 2026-12-10) ») : la console la lit dans
// app_update_status.version_name, sans migration.
val appBuildTime: String = run {
    val explicit = (project.findProperty("buildTime") as String?)?.trim()?.takeIf { it.isNotEmpty() }
    val fromCommit = if (explicit == null && System.getenv("GITHUB_ACTIONS") == "true") {
        runCatching {
            providers.exec { commandLine("git", "log", "-1", "--format=%cI") }.standardOutput.asText.get().trim()
        }.getOrNull()?.takeIf { it.isNotEmpty() }
    } else null
    (explicit ?: fromCommit)?.let { runCatching { OffsetDateTime.parse(it).toInstant().toString() }.getOrNull() } ?: ""
}

android {
    namespace = "fr.controleparental.child"
    compileSdk = 35

    defaultConfig {
        applicationId = "fr.controleparental.child"
        minSdk = 26
        targetSdk = 35
        versionCode = appVersionCode
        versionName = if (appBuildTime.isNotEmpty()) "$appVersionName (build $appVersionCode, ${appBuildTime.take(10)})"
            else "$appVersionName (build $appVersionCode)"
        buildConfigField("String", "BUILD_TIME", "\"$appBuildTime\"")

        buildConfigField("String", "SUPABASE_URL", "\"$supabaseUrl\"")
        buildConfigField("String", "SUPABASE_ANON_KEY", "\"$supabaseAnonKey\"")
        buildConfigField("String", "UPDATE_MANIFEST_URL", "\"$updateManifestUrl\"")
        buildConfigField("boolean", "UPDATE_ALLOW_CLEARTEXT", updateAllowCleartext.toString())
        // LOT 18 : délai avant TOUT démarrage d'installation = minimum + tirage aléatoire
        // (3 à 30 min) — l'heure de mise à jour ne dit rien d'un appel (docs/22).
        buildConfigField("long", "UPDATE_START_MIN_MS", "180000L")
        buildConfigField("long", "UPDATE_START_JITTER_MS", "1620000L")

        // --- LOT 1 — Observation transparente ---------------------------------
        // Journal d'appels (métadonnées) : fonction SENSIBLE (READ_CALL_LOG).
        // Désactivée par défaut pour limiter le risque de refus Play ; activable
        // via -PfeatureCallLog=true à la compilation. Même activée, elle reste
        // conditionnée au consentement runtime et visible par l'enfant.
        // NE PAS activer en release tant que le hachage des numéros n'est pas
        // déplacé côté serveur (voir ci-dessous et Config.commHashPepper).
        val featureCallLog: Boolean =
            (project.findProperty("featureCallLog") as String?)?.toBoolean() ?: false
        buildConfigField("boolean", "FEATURE_CALL_LOG", featureCallLog.toString())

        // Poivre (pepper) de hachage LOCAL des numéros de correspondants.
        // LIMITE CONNUE : compilé dans l'APK, donc extractible → le hash local est
        // réversible par force brute (numéros à faible entropie). Ce n'est PAS une
        // protection réelle du numéro, seulement une clé de regroupement. Le
        // hachage/HMAC doit passer CÔTÉ SERVEUR (Edge Function) avant toute
        // activation de FEATURE_CALL_LOG en release.
        val commHashPepper: String =
            (project.findProperty("commHashPepper") as String?) ?: "dev-pepper-change-me"
        buildConfigField("String", "COMM_HASH_PEPPER", "\"$commHashPepper\"")

        // --- LOT 4 — Filtrage réseau (sinkhole DNS local) ---------------------
        // Résolveur public amont pour les requêtes AUTORISÉES. Quad9 (9.9.9.9) par
        // défaut : respectueux de la vie privée et bloque lui-même les domaines
        // malveillants (défense en profondeur). Aucun MITM : on ne transfère que la
        // requête DNS, jamais le trafic applicatif. Surchargeable -PdnsUpstream=.
        val dnsUpstream: String = (project.findProperty("dnsUpstream") as String?) ?: "9.9.9.9"
        buildConfigField("String", "DNS_UPSTREAM", "\"$dnsUpstream\"")

        // Filtrage réseau (VpnService local). ON par défaut ; désactivable via
        // -PfeatureNetworkFilter=false pour une variante/soumission Play sans VPN
        // (voir docs/09-LOT4-FILTRAGE.md §déclaration Play). Le VpnService exige en
        // plus le consentement runtime (VpnService.prepare), toujours visible.
        val featureNetworkFilter: Boolean =
            (project.findProperty("featureNetworkFilter") as String?)?.toBoolean() ?: true
        buildConfigField("boolean", "FEATURE_NETWORK_FILTER", featureNetworkFilter.toString())

        // --- LOT 6 — Bien-être & sécurité ado (détection ON-DEVICE) -----------
        // Analyse LOCALE du texte des notifications → seule une ALERTE de
        // métadonnées remonte (catégorie/gravité/app), JAMAIS le contenu (ligne
        // rouge, docs/11-LOT6-BIEN-ETRE.md). Interrupteur de build (kill switch
        // pour une variante Play sans l'accès aux notifications). Même activée, la
        // fonction est triplement gardée au RUNTIME : profil preteen/teen,
        // consentement `safety_settings.analysis_enabled` (OFF par défaut), et
        // l'accès aux notifications accordé par l'ado dans les Réglages système
        // (NotificationListenerService lié par le système — jamais forcé).
        val featureSafetySignals: Boolean =
            (project.findProperty("featureSafetySignals") as String?)?.toBoolean() ?: true
        buildConfigField("boolean", "FEATURE_SAFETY_SIGNALS", featureSafetySignals.toString())

        // --- LOT 3 — Localisation EN ARRIÈRE-PLAN -----------------------------
        // ACCESS_BACKGROUND_LOCATION = permission SENSIBLE Play. Pilotée par un
        // PRODUCT FLAVOR (ci-dessous), PAS seulement par BuildConfig : la variante
        // « noBgLocation » RETIRE réellement la permission du manifeste fusionné
        // (overlay tools:node="remove"), pour une soumission Play sans arrière-plan
        // si Google refuse la justification. BuildConfig.FEATURE_BACKGROUND_LOCATION
        // (défini par flavor) gate en plus la demande au runtime.

        // Déclaration anti-stalkerware : l'app est un outil de surveillance PARENTALE.
        // (Le flag Play Console child_monitoring se règle à la publication ; voir docs.)
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseKeystorePath!!)
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            // Sans secrets de signature, l'APK release reste NON signé (non installable) :
            // le CI produit alors l'APK debug et l'indique clairement.
            if (hasReleaseSigning) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        // LOT 13c — Variante RÉSERVÉE AU TÉLÉPHONE VIRTUEL (émulateur de la CI), jamais
        // livrée : identique à « debug », plus le manifeste src/e2e/ qui autorise le
        // HTTP en clair vers 10.0.2.2 (Supabase LOCAL de test sur la machine hôte).
        // Les APK debug et release n'ont pas cette permission : contrôle automatique
        // e2e/telephone-virtuel/garde-fous-apk.mjs. Voir docs/16-TELEPHONE-VIRTUEL.md.
        create("e2e") {
            initWith(getByName("debug"))
            matchingFallbacks += "debug"
            // LOT 18 : « testOnly » de la variante d'essai (vrai par défaut, voir src/e2e/AndroidManifest.xml).
            manifestPlaceholders["e2eTestOnly"] =
                ((project.findProperty("e2eTestOnly") as String?)?.toBoolean() ?: true).toString()
            // LOT 18 — POINT D'ESSAI : délai avant installation réduit à 0–10 s pour que S22
            // tienne en 2 min. Les APK livrés gardent 3–30 min (tirage couvert par UpdatePolicyTest).
            buildConfigField("long", "UPDATE_START_MIN_MS", "0L")
            buildConfigField("long", "UPDATE_START_JITTER_MS", "10000L")
        }
    }

    // --- LOT 3 — Variantes de localisation en arrière-plan --------------------
    // withBgLocation (défaut) : conserve ACCESS_BACKGROUND_LOCATION (manifeste
    //   principal) ; FEATURE_BACKGROUND_LOCATION=true.
    // noBgLocation : l'overlay src/noBgLocation/AndroidManifest.xml RETIRE la
    //   permission du manifeste fusionné (tools:node="remove") ;
    //   FEATURE_BACKGROUND_LOCATION=false. Variante de repli pour Play.
    // Build : ./gradlew :app:assembleWithBgLocationDebug (ou assembleNoBgLocationDebug).
    flavorDimensions += "backgroundLocation"
    productFlavors {
        create("withBgLocation") {
            dimension = "backgroundLocation"
            isDefault = true
            buildConfigField("boolean", "FEATURE_BACKGROUND_LOCATION", "true")
        }
        create("noBgLocation") {
            dimension = "backgroundLocation"
            buildConfigField("boolean", "FEATURE_BACKGROUND_LOCATION", "false")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    // LOT 16 — Captures d'écran de référence sur JVM (Robolectric + Roborazzi, rendu
    // natif) : ressources Android disponibles dans les tests, images écrites dans
    // app/build/outputs/roborazzi/ (publiées en artefact par la CI).
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.systemProperty("roborazzi.test.record", "true")
                it.maxHeapSize = "3g"
                // Message complet des échecs dans le journal de la CI (rapports en artefact sinon).
                it.testLogging {
                    events("failed")
                    exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
                    showStackTraces = false
                }
            }
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    // « Mes données » relit l'état de l'analyse à chaque retour sur l'écran (LifecycleResumeEffect).
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.6")
    implementation("androidx.activity:activity-compose:1.9.2")
    // LOT 16 — écran de démarrage (API SplashScreen, rétroportée jusqu'à Android 8).
    implementation("androidx.core:core-splashscreen:1.0.1")
    // play-services-location tire transitivement androidx.fragment 1.0 : avant 1.3,
    // FragmentActivity casse le retour des demandes de permission (ActivityResult).
    // Version explicite récente (lint InvalidFragmentVersionForActivityResult).
    implementation("androidx.fragment:fragment-ktx:1.8.5")

    val composeBom = platform("androidx.compose:compose-bom:2024.09.03")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    debugImplementation("androidx.compose.ui:ui-tooling")
    // LOT 16 — activité d'accueil des tests Compose (variante debug seulement, jamais en release).
    debugImplementation("androidx.compose.ui:ui-test-manifest")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // Réseau (GoTrue / PostgREST)
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // Stockage chiffré de la session + identifiants d'appareil
    implementation("androidx.security:security-crypto:1.1.0-alpha06")

    // Planification de la collecte d'agrégats (repli fiable hors du service,
    // résistant à Doze : contrainte réseau + périodicité ~ toutes les heures).
    implementation("androidx.work:work-runtime-ktx:2.9.1")

    // LOT 3 — Localisation : FusedLocationProviderClient + GeofencingClient.
    implementation("com.google.android.gms:play-services-location:21.3.0")

    // Tests unitaires JVM (moteur de règles PUR, sans dépendance Android).
    testImplementation("junit:junit:4.13.2")
    // Vraie implémentation org.json en test JVM (celle d'android.jar n'est qu'un bouchon).
    testImplementation("org.json:json:20240303")
    // Vecteurs dorés DNS : nos réponses fabriquées relues par une implémentation indépendante (DnsGoldenTest).
    testImplementation("dnsjava:dnsjava:3.6.3")
    // LOT 16 — captures d'écran de référence de l'interface enfant (JVM, sans émulateur).
    testImplementation(composeBom)
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("androidx.test:core:1.6.1")
    testImplementation("androidx.test.ext:junit:1.2.1")
    testImplementation("org.robolectric:robolectric:4.14.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.40.1")
}
