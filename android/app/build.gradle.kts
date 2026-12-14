plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// MAJOR.MINOR lives in android/version.txt. The release workflow adds its run number as the patch and the build number.
val baseVersion = rootProject.file("version.txt").readText().trim()
val versionNameFromEnv = System.getenv("VERSION_NAME") ?: "$baseVersion.0"
val versionCodeFromEnv = (System.getenv("VERSION_CODE") ?: "1").toInt()
val keystorePath: String? = System.getenv("SIGNING_KEYSTORE_FILE")

// The web half (../web) is packed into the app as assets/web. There is no build step for it.
val webAssets = layout.buildDirectory.dir("generated/webAssets")
val copyWeb = tasks.register<Copy>("copyWeb") {
    from(rootProject.file("../web")) { exclude("preview.mjs") }
    into(webAssets.map { it.dir("web") })
}

android {
    namespace = "uk.co.grainserver.sheetcompanion"
    compileSdk = 35

    defaultConfig {
        applicationId = "uk.co.grainserver.sheetcompanion"
        minSdk = 26
        targetSdk = 35
        versionCode = versionCodeFromEnv
        versionName = versionNameFromEnv
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                storeFile = file(keystorePath)
                storeType = "pkcs12"
                storePassword = System.getenv("SIGNING_STORE_PASSWORD")
                keyAlias = System.getenv("SIGNING_KEY_ALIAS")
                keyPassword = System.getenv("SIGNING_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // A test build installs beside the released app (its own id and name) instead of needing it removed.
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-test"
            resValue("string", "app_label", "Sheet Companion test")
        }
        release {
            resValue("string", "app_label", "Sheet Companion")
            isMinifyEnabled = false
            // Without the signing secrets (a local build) the release is signed with the debug key so it still installs.
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    sourceSets["main"].assets.srcDir(webAssets)
}

tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
}
