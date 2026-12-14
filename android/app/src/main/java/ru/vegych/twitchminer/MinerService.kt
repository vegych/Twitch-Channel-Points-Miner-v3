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
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream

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
        const val ACTION_RESTART = "ru.vegych.twitchminer.action.RESTART"

        @Volatile
        private var nodeStarted = false
    }

    external fun startNodeWithArguments(arguments: Array<String>): Int

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onCreate() {
        super.onCreate()
        try {
            createNotificationChannel()
            startForeground(NOTIFICATION_ID, buildNotification(getString(R.string.notification_text)))
            acquireLocks()
        } catch (t: Throwable) {
            Log.e(TAG, "startForeground failed", t)
            writeError("Не удалось запустить foreground service: ${t.javaClass.simpleName}: ${t.message}")
            stopSelf()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_RESTART) {
            // Перезапуск движка: гасим процесс :miner, MainActivity поднимет сервис заново.
            try {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } catch (_: Throwable) {
            }
            stopSelf()
            Handler(Looper.getMainLooper()).postDelayed({
                android.os.Process.killProcess(android.os.Process.myPid())
            }, 300)
            return START_NOT_STICKY
        }

        if (!nodeStarted) {
            nodeStarted = true
            File(File(filesDir, "data"), "miner-error.txt").delete()
            Thread {
                try {
                    val appDir = File(filesDir, "miner")
                    val dataDir = File(filesDir, "data")
                    if (!dataDir.exists()) dataDir.mkdirs()

                    copyNodeProjectIfNeeded(appDir)

                    System.loadLibrary("native-lib")
                    System.loadLibrary("node")

                    val code = startNodeWithArguments(
                        arrayOf("node", File(appDir, "bootstrap.cjs").absolutePath),
                    )
                    Log.i(TAG, "Node exited with code $code")
                    writeError("Движок Node завершился с кодом $code. Подробности — в node.log.")
                    stopSelf()
                } catch (t: Throwable) {
                    Log.e(TAG, "Node failed to start", t)
                    writeError(
                        "Не удалось запустить Node: ${t.javaClass.simpleName}: ${t.message}\n\n" +
                            t.stackTraceToString().take(4000),
                    )
                    stopSelf()
                }
            }.start()
        }
        // Не перезапускаем автоматически: при ошибке лучше показать её и дать
        // пользователю нажать «Повторить запуск», чем уйти в цикл падений.
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        releaseLocks()
        super.onDestroy()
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
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(0, "Открыть", openIntent)
            .build()
    }

    private fun updateNotification(text: String) {
        try {
            val manager = getSystemService(NotificationManager::class.java)
            manager.notify(NOTIFICATION_ID, buildNotification(text))
        } catch (t: Throwable) {
            Log.e(TAG, "updateNotification failed", t)
        }
    }

    private fun writeError(message: String) {
        try {
            val dir = File(filesDir, "data").apply { mkdirs() }
            File(dir, "miner-error.txt").writeText(message)
        } catch (t: Throwable) {
            Log.e(TAG, "writeError failed", t)
        }
        notifyError(message.lineSequence().firstOrNull() ?: "Ошибка движка")
    }

    private fun notifyError(message: String) {
        try {
            val manager = getSystemService(NotificationManager::class.java)
            val openIntent = PendingIntent.getActivity(
                this,
                1,
                Intent(this, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            manager.notify(
                NOTIFICATION_ID + 1,
                NotificationCompat.Builder(this, CHANNEL_ID)
                    .setContentTitle("Twitch Miner: ошибка")
                    .setContentText(message.take(180))
                    .setSmallIcon(android.R.drawable.stat_notify_error)
                    .setContentIntent(openIntent)
                    .setAutoCancel(true)
                    .build(),
            )
        } catch (t: Throwable) {
            Log.e(TAG, "notifyError failed", t)
        }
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
