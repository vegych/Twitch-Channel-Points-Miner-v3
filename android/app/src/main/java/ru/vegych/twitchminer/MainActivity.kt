package ru.vegych.twitchminer

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.provider.OpenableColumns
import android.provider.Settings
import android.view.Gravity
import android.view.Menu
import android.view.MenuItem
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var progress: ProgressBar
    private lateinit var errorView: TextView
    private var loadedOnce = false
    private var loadAttempts = 0

    private val prefs by lazy { getSharedPreferences(MinerService.PREFS, Context.MODE_PRIVATE) }
    private val baseUrl = "http://127.0.0.1:3000"

    private val importLauncher = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        if (uris.isNullOrEmpty()) return@registerForActivityResult
        var copied = 0
        for (uri in uris) {
            if (copyImportedFile(uri)) copied += 1
        }
        Toast.makeText(this, "Импортировано файлов: $copied", Toast.LENGTH_LONG).show()
        if (copied > 0) {
            AlertDialog.Builder(this)
                .setTitle("Импорт завершён")
                .setMessage(
                    "Данные сохранены. Чтобы движок перечитал config.json и .env, " +
                        "закройте приложение полностью и откройте снова.",
                )
                .setPositiveButton("Закрыть приложение") { _, _ ->
                    finishAffinity()
                    Process.killProcess(Process.myPid())
                }
                .setNegativeButton("Позже", null)
                .show()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        supportActionBar?.title = getString(R.string.app_name)

        val root = FrameLayout(this)
        webView = WebView(this)
        progress = ProgressBar(this).apply {
            visibility = ProgressBar.VISIBLE
        }
        errorView = TextView(this).apply {
            setTextColor(Color.parseColor("#FCA5A5"))
            gravity = Gravity.CENTER
            textSize = 14f
            visibility = TextView.GONE
        }

        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
        root.addView(
            progress,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            ),
        )
        root.addView(
            errorView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            ),
        )
        setContentView(root)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            allowFileAccess = false
            mediaPlaybackRequiresUserGesture = false
        }
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                progress.visibility = ProgressBar.GONE
                errorView.visibility = TextView.GONE
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                if (request?.isForMainFrame != true) return
                if (loadAttempts < 30) {
                    loadAttempts += 1
                    view?.postDelayed({ loadPanel() }, 1500)
                } else {
                    progress.visibility = ProgressBar.GONE
                    errorView.text = "Не удалось подключиться к локальному серверу.\n" +
                        "Проверьте уведомление «Twitch Miner» и откройте приложение снова."
                    errorView.visibility = TextView.VISIBLE
                }
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val url = request?.url?.toString() ?: return false
                if (url.startsWith(baseUrl)) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    true
                } catch (_: Exception) {
                    true
                }
            }
        }

        requestNotificationPermission()
        startMinerService()
        if (!prefs.getBoolean("battery_notice_shown", false)) {
            showBatteryNotice()
        }
        loginAndLoad()
    }

    override fun onResume() {
        super.onResume()
        if (loadedOnce && webView.url.isNullOrBlank()) loginAndLoad()
    }

    override fun onCreateOptionsMenu(menu: Menu): Boolean {
        menu.add(0, 1, 0, "Настройка Telegram")
        menu.add(0, 2, 1, "Импорт данных с ПК")
        menu.add(0, 3, 2, "Обновить страницу")
        menu.add(0, 4, 3, "Настройки батареи")
        menu.add(0, 5, 4, "Пароль локальной панели")
        return true
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        return when (item.itemId) {
            1 -> {
                showTelegramDialog()
                true
            }
            2 -> {
                importLauncher.launch(arrayOf("*/*"))
                true
            }
            3 -> {
                loadAttempts = 0
                loginAndLoad()
                true
            }
            4 -> {
                openBatterySettings()
                true
            }
            5 -> {
                val password = prefs.getString(MinerService.KEY_PANEL_PASSWORD, "").orEmpty()
                AlertDialog.Builder(this)
                    .setTitle("Пароль локальной панели")
                    .setMessage(
                        if (password.isBlank()) "Пароль ещё не создан. Запустите фарм и откройте меню снова."
                        else "Если интерфейс просит пароль, введите:\n\n$password",
                    )
                    .setPositiveButton("OK", null)
                    .show()
                true
            }
            else -> super.onOptionsItemSelected(item)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    // ------------------------------------------------------------- запуск

    private fun startMinerService() {
        val intent = Intent(this, MinerService::class.java)
        ContextCompat.startForegroundService(this, intent)
    }

    private fun loginAndLoad() {
        progress.visibility = ProgressBar.VISIBLE
        Thread {
            val serverUp = waitForServer()
            if (!serverUp) {
                runOnUiThread {
                    progress.visibility = ProgressBar.GONE
                    errorView.text = "Локальный сервер не запустился за 60 секунд.\n" +
                        "Откройте настройки батареи и разрешите работу в фоне, затем перезапустите приложение."
                    errorView.visibility = TextView.VISIBLE
                }
                return@Thread
            }

            val password = prefs.getString(MinerService.KEY_PANEL_PASSWORD, "").orEmpty()
            if (password.isNotBlank()) {
                val cookie = login(password)
                if (cookie != null) {
                    runOnUiThread {
                        CookieManager.getInstance().setCookie(baseUrl, cookie)
                        CookieManager.getInstance().flush()
                    }
                }
            }
            runOnUiThread {
                loadedOnce = true
                loadAttempts = 0
                webView.loadUrl(baseUrl)
            }
        }.start()
    }

    private fun waitForServer(): Boolean {
        repeat(120) {
            try {
                val connection = URL("$baseUrl/api/health").openConnection() as HttpURLConnection
                connection.connectTimeout = 1000
                connection.readTimeout = 1000
                val code = connection.responseCode
                connection.disconnect()
                if (code == 200) return true
            } catch (_: Exception) {
                // сервер ещё стартует
            }
            Thread.sleep(500)
        }
        return false
    }

    private fun login(password: String): String? {
        return try {
            val connection = URL("$baseUrl/api/auth/login").openConnection() as HttpURLConnection
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.connectTimeout = 3000
            connection.readTimeout = 3000
            connection.setRequestProperty("Content-Type", "application/json")
            val body = JSONObject().put("password", password).toString()
            connection.outputStream.use { it.write(body.toByteArray()) }

            val code = connection.responseCode
            val cookieHeader = connection.getHeaderField("Set-Cookie")
                ?: connection.headerFields
                    ?.entries
                    ?.firstOrNull { it.key.equals("Set-Cookie", ignoreCase = true) }
                    ?.value
                    ?.firstOrNull()
            connection.disconnect()
            if (code == 200 && cookieHeader != null) cookieHeader.substringBefore(';') else null
        } catch (_: Exception) {
            null
        }
    }

    private fun loadPanel() {
        webView.loadUrl(baseUrl)
    }

    // ------------------------------------------------------------- настройки

    private fun showBatteryNotice() {
        AlertDialog.Builder(this)
            .setTitle("Работа в фоне")
            .setMessage(
                "Приложение фармит в фоне и постоянно использует сеть, Wi-Fi и WebSocket. " +
                    "Из-за этого может заметно увеличиться расход батареи и мобильного трафика, " +
                    "а телефон — нагреваться.\n\n" +
                    "Для стабильной работы:\n" +
                    "• держите телефон на зарядке;\n" +
                    "• используйте Wi-Fi;\n" +
                    "• отключите оптимизацию батареи для приложения;\n" +
                    "• не закрывайте приложение из списка недавних.",
            )
            .setPositiveButton("Отключить оптимизацию") { _, _ -> openBatterySettings() }
            .setNegativeButton("Продолжить", null)
            .setOnDismissListener {
                prefs.edit().putBoolean("battery_notice_shown", true).apply()
            }
            .show()
    }

    private fun openBatterySettings() {
        try {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                .setData(Uri.parse("package:$packageName"))
            startActivity(intent)
        } catch (_: Exception) {
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$packageName"),
                    ),
                )
            } catch (_: Exception) {
                Toast.makeText(this, "Откройте настройки батареи вручную", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun showTelegramDialog() {
        val envFile = File(File(filesDir, "data"), ".env")
        val lines = if (envFile.exists()) envFile.readLines().toMutableList() else mutableListOf()

        fun value(key: String): String = lines
            .firstOrNull { it.trimStart().startsWith("$key=") }
            ?.substringAfter('=')
            ?.trim()
            ?.trim('"')
            .orEmpty()

        val token = EditText(this).apply {
            hint = "Bot token"
            setText(value("TELEGRAM_BOT_TOKEN"))
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        val chatId = EditText(this).apply {
            hint = "Chat ID"
            setText(value("TELEGRAM_CHAT_ID"))
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 16, 48, 0)
            addView(token)
            addView(chatId)
        }

        AlertDialog.Builder(this)
            .setTitle("Telegram-логи")
            .setMessage(
                "Бот будет только присылать логи получения очков и дропсов. " +
                    "Управление остаётся в локальном интерфейсе. После сохранения закройте " +
                    "приложение полностью и откройте снова.",
            )
            .setView(box)
            .setPositiveButton("Сохранить") { _, _ ->
                lines.removeAll {
                    it.trimStart().startsWith("TELEGRAM_BOT_TOKEN=") ||
                        it.trimStart().startsWith("TELEGRAM_CHAT_ID=")
                }
                if (token.text.toString().isNotBlank()) {
                    lines.add("TELEGRAM_BOT_TOKEN=${token.text.toString().trim()}")
                }
                if (chatId.text.toString().isNotBlank()) {
                    lines.add("TELEGRAM_CHAT_ID=${chatId.text.toString().trim()}")
                }
                envFile.parentFile?.mkdirs()
                FileOutputStream(envFile, false).use { out ->
                    out.write(lines.joinToString("\n").trimEnd().plus("\n").toByteArray())
                }
                Toast.makeText(this, "Сохранено. Перезапустите приложение.", Toast.LENGTH_LONG).show()
            }
            .setNegativeButton("Отмена", null)
            .show()
    }

    private fun copyImportedFile(uri: Uri): Boolean {
        val name = displayName(uri) ?: return false
        val targetName = when (name) {
            ".env", "env.txt", "miner.env", "twitch-miner.env" -> ".env"
            else -> name
        }
        val allowed = setOf(
            "config.json",
            "points.json",
            "bets.json",
            "channel-history.json",
            "logs.json",
            "updates.json",
        )
        if (targetName != ".env" && targetName !in allowed) {
            Toast.makeText(this, "Пропущен файл: $name", Toast.LENGTH_SHORT).show()
            return false
        }
        return try {
            val dir = File(filesDir, "data").apply { mkdirs() }
            contentResolver.openInputStream(uri).use { input ->
                if (input == null) return false
                FileOutputStream(File(dir, targetName)).use { output ->
                    input.copyTo(output, 64 * 1024)
                }
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun displayName(uri: Uri): String? {
        return try {
            contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (index >= 0 && cursor.moveToFirst()) cursor.getString(index) else null
            }
        } catch (_: Exception) {
            uri.lastPathSegment
        }
    }

    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        ActivityCompat.requestPermissions(
            this,
            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
            1001,
        )
    }
}
