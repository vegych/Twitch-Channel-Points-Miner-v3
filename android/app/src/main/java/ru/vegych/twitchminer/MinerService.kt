package ru.vegych.twitchminer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.security.SecureRandom

/**
 * Держит Node-сервер майнера в фоне.
 *
 * Код приложения лежит в files/miner, данные (config.json, .env, логи) —
 * в files/data. При обновлении APK код перезаписывается, данные сохраняются.
 */
class MinerService : Service() {

    companion object {
        private const val TAG = "MinerService"
        const val CHANNEL_ID = "miner"
        const val NOTIFICATION_ID = 1001
        const val PREFS = "miner_prefs"
        const val KEY_ASSET_VERSION = "asset_version"
        const val KEY_PANEL_PASSWORD = "panel_password"

        @Volatile
        private var nodeStarted = false
    }

    external fun startNodeWithArguments(arguments: Array<String>): Int

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startForeground(NOTIFICATION_ID, buildNotification(getString(R.string.notification_text)))
        acquireLocks()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!nodeStarted) {
            nodeStarted = true
            Thread {
                try {
                    val appDir = File(filesDir, "miner")
                    val dataDir = File(filesDir, "data")
                    if (!dataDir.exists()) dataDir.mkdirs()

                    ensureEnv(dataDir)
                    copyNodeProjectIfNeeded(appDir)

                    System.loadLibrary("native-lib")
                    System.loadLibrary("node")

                    val code = startNodeWithArguments(
                        arrayOf("node", File(appDir, "bootstrap.cjs").absolutePath),
                    )
                    Log.i(TAG, "Node exited with code $code")
                    // Node в этом процессе повторно не стартует: завершаем процесс,
                    // Android поднимет foreground service заново (START_STICKY).
                    Thread.sleep(2000)
                    android.os.Process.killProcess(android.os.Process.myPid())
                } catch (t: Throwable) {
                    Log.e(TAG, "Node failed to start", t)
                    notifyError(t.message ?: t.javaClass.simpleName)
                }
            }.start()
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        releaseLocks()
        super.onDestroy()
    }

    // ------------------------------------------------------------------ .env

    private fun ensureEnv(dataDir: File) {
        val envFile = File(dataDir, ".env")
        val lines = if (envFile.exists()) {
            envFile.readLines().toMutableList()
        } else {
            mutableListOf()
        }

        fun read(key: String): String? = lines
            .firstOrNull { it.trimStart().startsWith("$key=") }
            ?.substringAfter('=')
            ?.trim()
            ?.trim('"')

        var password = read("PANEL_PASSWORD")
        if (password.isNullOrBlank()) {
            password = randomPassword()
            lines.removeAll { it.trimStart().startsWith("PANEL_PASSWORD=") }
            lines.add("PANEL_PASSWORD=$password")
        }

        // Локальный интерфейс должен открываться без Telegram.
        for (pair in listOf(
            "PANEL_BROWSER_DISABLED" to "false",
            "MINIAPP_URL" to "",
        )) {
            if (read(pair.first).isNullOrBlank()) {
                lines.removeAll { it.trimStart().startsWith("${pair.first}=") }
                lines.add("${pair.first}=${pair.second}")
            }
        }

        FileOutputStream(envFile, false).use { out ->
            out.write(lines.joinToString("\n").trimEnd().plus("\n").toByteArray())
        }

        getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PANEL_PASSWORD, password)
            .apply()
    }

    private fun randomPassword(): String {
        val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
        val random = SecureRandom()
        return buildString {
            repeat(32) { append(alphabet[random.nextInt(alphabet.length)]) }
        }
    }

    // -------------------------------------------------------- код приложения

    private fun copyNodeProjectIfNeeded(appDir: File) {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val installed = prefs.getString(KEY_ASSET_VERSION, null)
        val bootstrap = File(appDir, "bootstrap.cjs")

        if (installed == BuildConfig.VERSION_NAME && bootstrap.exists()) return

        updateNotification("Подготовка файлов…")
        if (appDir.exists()) appDir.deleteRecursively()
        appDir.mkdirs()

        copyAssetFolder("nodejs-project", appDir)
        prefs.edit().putString(KEY_ASSET_VERSION, BuildConfig.VERSION_NAME).apply()
        updateNotification(getString(R.string.notification_text))
        Log.i(TAG, "Node project copied for version ${BuildConfig.VERSION_NAME}")
    }

    private fun copyAssetFolder(from: String, to: File) {
        val children = assets.list(from) ?: emptyArray()
        if (children.isEmpty()) {
            copyAssetFile(from, to)
            return
        }
        if (!to.exists()) to.mkdirs()
        for (child in children) {
            copyAssetFolder("$from/$child", File(to, child))
        }
    }

    private fun copyAssetFile(from: String, to: File) {
        to.parentFile?.mkdirs()
        assets.open(from).use { input ->
            FileOutputStream(to).use { output -> copyStream(input, output) }
        }
    }

    @Throws(IOException::class)
    private fun copyStream(input: InputStream, output: FileOutputStream) {
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read <= 0) break
            output.write(buffer, 0, read)
        }
    }

    // ------------------------------------------------------------ уведомление

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.notification_channel_description)
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_stat_miner)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(0, "Открыть", openIntent)
            .build()
    }

    private fun updateNotification(text: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun notifyError(message: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(
            NOTIFICATION_ID + 1,
            NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("Twitch Miner: ошибка")
                .setContentText(message.take(180))
                .setSmallIcon(R.drawable.ic_stat_miner)
                .setAutoCancel(true)
                .build(),
        )
    }

    // ----------------------------------------------------------------- locks

    private fun acquireLocks() {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "twitch-miner:cpu").apply {
            setReferenceCounted(false)
            acquire()
        }

        val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "twitch-miner:wifi").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Throwable) {
        }
        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Throwable) {
        }
        wakeLock = null
        wifiLock = null
    }
}
