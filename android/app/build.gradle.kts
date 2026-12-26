plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val keystore: String? = System.getenv("AKATSUKI_KEYSTORE_FILE")

android {
    namespace = "com.celeritas7.akatsuki.location"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "com.celeritas7.akatsuki.location"
        minSdk = 33
        targetSdk = 36
        // Must grow with every release, or the phone refuses the update.
        versionCode = (System.getenv("AKATSUKI_VERSION_CODE") ?: "1").toInt()
        versionName = "1.0.$versionCode"
        buildConfigField("String", "ENDPOINT", "\"https://wylxvmkcrexwfpjpbhyy.supabase.co/functions/v1/akatsuki-ping\"")
    }
    signingConfigs {
        if (keystore != null) create("release") {
            storeFile = file(keystore)
            storePassword = System.getenv("AKATSUKI_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("AKATSUKI_KEY_ALIAS")
            keyPassword = System.getenv("AKATSUKI_KEYSTORE_PASSWORD")
        }
    }
    buildTypes {
        debug { applicationIdSuffix = ".debug" }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions { unitTests.isIncludeAndroidResources = true }
    lint { warningsAsErrors = false; abortOnError = true }
}

// No libraries in the app itself: nothing that could send data anywhere.
dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16")
}
