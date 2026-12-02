pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "ControleParentalEnfant"
include(":app")

// LOT 13c — « Téléphone virtuel » : deux petites applis RÉSERVÉES AUX ESSAIS, jamais
// livrées (docs/16-TELEPHONE-VIRTUEL.md). Elles ne touchent pas au module :app.
//   :jeufictif — une appli quelconque à bloquer / limiter, qui sait aussi publier
//                une notification de test (analyse de bien-être) ;
//   :robot     — le « doigt et l'œil » des essais (UI Automator) : lit l'écran.
include(":jeufictif")
project(":jeufictif").projectDir = file("essais/jeufictif")
include(":robot")
project(":robot").projectDir = file("essais/robot")
