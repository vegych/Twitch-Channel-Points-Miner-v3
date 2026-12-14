import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val minerPackage = JsonSlurper().parse(rootProject.file("../package.json")) as Map<*, *>
val minerVersion = minerPackage["version"].toString()
val versionParts = minerVersion.split(".")
val minerVersionCode =
    (versionParts.getOrNull(0)?.toIntOrNull() ?: 1) * 10000 +
        (versionParts.getOrNull(1)?.toIntOrNull() ?: 0) * 100 +
        (versionParts.getOrNull(2)?.toIntOrNull() ?: 0)

val generatedAssetsRoot = layout.buildDirectory.dir("generated/assets")
val generatedNodeAssets = generatedAssetsRoot.map { it.dir("nodejs-project") }

val syncNodeAssets = tasks.register("syncNodeAssets") {
    val srcServer = rootProject.file("../server.cjs")
    val srcDist = rootProject.file("../dist")
    val srcPackage = rootProject.file("../package.json")

    inputs.file(srcServer)
    inputs.dir(srcDist)
    inputs.file(srcPackage)
    outputs.dir(generatedAssetsRoot)

    doLast {
        val out = generatedNodeAssets.get().asFile
        out.deleteRecursively()
        out.mkdirs()
        srcServer.copyTo(File(out, "server.cjs"), overwrite = true)
        srcDist.copyRecursively(File(out, "dist"), overwrite = true)
        srcPackage.copyTo(File(out, "package.json"), overwrite = true)

        File(out, "bootstrap.cjs").writeText(
            """
            const path = require('path');
            const appDir = __dirname;
            const dataDir = path.join(appDir, '..', 'data');
            process.env.MINER_DATA_DIR = dataDir;
            process.env.DIST_DIR = path.join(appDir, 'dist');
            process.env.APP_VERSION = '$minerVersion';
            process.env.HOST = '127.0.0.1';
            process.env.PORT = '3000';
            process.env.HTTPS_PORT = '0';
            process.env.NODE_ENV = 'production';
            process.env.PANEL_BROWSER_DISABLED = 'false';
            process.env.OPEN_BROWSER = 'false';
            process.env.USE_HTTPS = 'false';
            process.env.PANEL_LOCAL_ONLY = 'true';
            process.env.MINIAPP_URL = '';
            process.env.PANEL_PASSWORD = '';
            const fs = require('fs');
            const logFile = path.join(dataDir, 'node.log');
            let logSize = 0;
            try { fs.writeFileSync(logFile, ''); } catch (e) {}
            const appendLog = (chunk) => {
              try {
                const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
                if (logSize + text.length > 200000) { fs.writeFileSync(logFile, ''); logSize = 0; }
                fs.appendFileSync(logFile, text);
                logSize += text.length;
              } catch (e) {}
            };
            const stdoutWrite = process.stdout.write.bind(process.stdout);
            const stderrWrite = process.stderr.write.bind(process.stderr);
            process.stdout.write = (chunk, encoding, callback) => { appendLog(chunk); return stdoutWrite(chunk, encoding, callback); };
            process.stderr.write = (chunk, encoding, callback) => { appendLog(chunk); return stderrWrite(chunk, encoding, callback); };
            process.on('uncaughtException', (err) => appendLog('\n[uncaught] ' + (err && err.stack ? err.stack : err) + '\n'));
            process.on('unhandledRejection', (err) => appendLog('\n[unhandled] ' + (err && err.stack ? err.stack : err) + '\n'));
            require('./server.cjs');
            """.trimIndent(),
        )
    }
}

tasks.named("preBuild") {
    dependsOn(syncNodeAssets)
}
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("Assets") }.configureEach {
    dependsOn(syncNodeAssets)
}

android {
    namespace = "ru.vegych.twitchminer"
    compileSdk = 34
    ndkVersion = "26.1.10909125"

    defaultConfig {
        applicationId = "ru.vegych.twitchminer"
        minSdk = 26
        targetSdk = 34
        versionCode = minerVersionCode
        versionName = minerVersion

        ndk {
            abiFilters += "arm64-v8a"
        }

        externalNativeBuild {
            cmake {
                cppFlags += "-std=c++17"
                arguments += "-DANDROID_STL=c++_shared"
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("CMakeLists.txt")
            version = "3.22.1"
        }
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        val propsFile = rootProject.file("keystore.properties")
        if (propsFile.exists()) {
            val props = Properties().apply { propsFile.inputStream().use { load(it) } }
            create("release") {
                storeFile = file(props.getProperty("storeFile"))
                storePassword = props.getProperty("storePassword")
                keyAlias = props.getProperty("keyAlias")
                keyPassword = props.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
                ?: signingConfigs.getByName("debug")
        }
        debug {
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    sourceSets["main"].jniLibs.srcDirs("libnode/bin")
    sourceSets["main"].assets.srcDir(generatedAssetsRoot)

    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.0")
}
