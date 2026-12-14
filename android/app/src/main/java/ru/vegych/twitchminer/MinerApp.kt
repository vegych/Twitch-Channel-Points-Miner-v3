package ru.vegych.twitchminer

import android.app.Application
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Пишет необработанные исключения в files/data/crash.txt для диагностики. */
class MinerApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                val dir = File(filesDir, "data").apply { mkdirs() }
                val time = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
                File(dir, "crash.txt").writeText(
                    "$time process=$packageName thread=${thread.name}\n\n" +
                        error.stackTraceToString(),
                )
            } catch (_: Throwable) {
                // не мешаем падению
            }
            previous?.uncaughtException(thread, error)
        }
    }
}
