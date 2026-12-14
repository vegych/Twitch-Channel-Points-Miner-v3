package ru.vegych.twitchminer

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat

/** Автозапуск фарма после перезагрузки телефона. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return
        try {
            ContextCompat.startForegroundService(
                context,
                Intent(context, MinerService::class.java),
            )
        } catch (t: Throwable) {
            Log.e("BootReceiver", "Не удалось запустить сервис", t)
        }
    }
}
