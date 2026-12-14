package ru.vegych.twitchminer

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.io.File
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
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult

        val uris = mutableListOf<Uri>()
        if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            val clip = data?.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri)
            } else {
                data?.data?.let { uris.add(it) }
            }
        }
        callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    /** Мост для кнопок в веб-настройках: батарея и перезапуск движка. */
    inner class AndroidBridge {
        @JavascriptInterface
        fun openBatterySettings() {
            runOnUiThread { this@MainActivity.openBatterySettings() }
        }

        @JavascriptInterface
        fun restartEngine() {
            runOnUiThread {
                try {
                    val intent = Intent(this@MainActivity, MinerService::class.java)
                        .setAction(MinerService.ACTION_RESTART)
                    ContextCompat.startForegroundService(this@MainActivity, intent)
                } catch (_: Throwable) {
                    // Ниже всё равно попробуем запустить заново.
                }

                Handler(Looper.getMainLooper()).postDelayed({
                    startMinerService()
                    loadAttempts = 0
                    loginAndLoad()
                }, 1600)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this)
        webView = WebView(this)
        progress = ProgressBar(this).apply { visibility = ProgressBar.VISIBLE }
        errorView = TextView(this).apply {
            setTextColor(Color.parseColor("#FCA5A5"))
            gravity = Gravity.CENTER
            textSize = 14f
            visibility = TextView.GONE
            setPadding(48, 24, 48, 24)
            setOnClickListener { showDiagnostics() }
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

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            allowFileAccess = false
            mediaPlaybackRequiresUserGesture = false
        }
        webView.addJavascriptInterface(AndroidBridge(), "Android")
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: WebChromeClient.FileChooserParams?,
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Throwable) {
                    this@MainActivity.filePathCallback = null
                    filePathCallback?.onReceiveValue(null)
                    false
                }
            }
        }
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
                    errorView.text = "Локальный сервер не запустился.\n\n" +
                        readDiagnostics().take(1500) +
                        "\n\nНажмите, чтобы открыть диагностику."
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

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    // ------------------------------------------------------------- запуск

    private fun startMinerService() {
        try {
            val intent = Intent(this, MinerService::class.java)
            ContextCompat.startForegroundService(this, intent)
        } catch (t: Throwable) {
            Toast.makeText(this, "Не удалось запустить движок: ${t.message}", Toast.LENGTH_LONG).show()
        }
    }

    private fun loginAndLoad() {
        progress.visibility = ProgressBar.VISIBLE
        Thread {
            val serverUp = waitForServer()
            if (!serverUp) {
                runOnUiThread {
                    progress.visibility = ProgressBar.GONE
                    errorView.text = "Локальный сервер не запустился.\n\n" +
                        readDiagnostics().take(1500) +
                        "\n\nНажмите, чтобы открыть диагностику."
                    errorView.visibility = TextView.VISIBLE
                }
                return@Thread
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

    private fun loadPanel() {
        webView.loadUrl(baseUrl)
    }

    // ----------------------------------------------------- аварийная диагностика

    private fun showDiagnostics() {
        val textView = TextView(this).apply {
            text = readDiagnostics()
            setTextIsSelectable(true)
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#E2E8F0"))
            setPadding(32, 16, 32, 16)
        }
        val scroll = ScrollView(this).apply { addView(textView) }
        AlertDialog.Builder(this)
            .setTitle("Диагностика")
            .setView(scroll)
            .setPositiveButton("OK", null)
            .show()
    }

    private fun readDiagnostics(): String {
        val dir = File(filesDir, "data")
        val builder = StringBuilder()
        try {
            for (name in listOf("miner-error.txt", "node.log", "crash.txt")) {
                val file = File(dir, name)
                if (!file.exists()) continue
                builder.appendLine("=== $name ===")
                builder.appendLine(file.readText().takeLast(10000))
            }
        } catch (t: Throwable) {
            builder.appendLine("Не удалось прочитать логи: ${t.message}")
        }
        if (builder.isBlank()) {
            builder.append("Логов пока нет. Движок не успел запуститься.")
        }
        return builder.toString()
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
