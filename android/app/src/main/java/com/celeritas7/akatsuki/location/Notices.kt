package com.celeritas7.akatsuki.location

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.celeritas7.akatsuki.location.core.*
import com.celeritas7.akatsuki.location.ui.MainActivity
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter

fun clockTime(t: Long): String {
    if (t == 0L) return "none yet"
    val z = Instant.ofEpochMilli(t).atZone(TOKYO)
    return z.format(DateTimeFormatter.ofPattern(if (z.toLocalDate() == LocalDate.now(TOKYO)) "HH:mm" else "d MMM HH:mm"))
}

object Notices {
    const val STATUS_ID = 1
    const val NO_FIX = 2
    const val NO_SEND = 3
    const val TOKEN = 4
    const val GAP = 5
    const val SETUP = 6

    fun channels(c: Context) = c.getSystemService(NotificationManager::class.java).createNotificationChannels(listOf(
        NotificationChannel("status", "Status (quiet)", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
        NotificationChannel("alerts", "Alerts", NotificationManager.IMPORTANCE_HIGH),
    ))

    private fun open(c: Context) = PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

    fun status(c: Context, mode: String): Notification {
        val s = c.app.store
        return Notification.Builder(c, "status")
            .setSmallIcon(R.drawable.ic_note)
            .setContentTitle("Last fix ${clockTime(s.get("last_fix"))} · sent ${clockTime(s.get("last_sent"))}")
            .setContentText("${s.count(FixState.WAITING)} waiting · timing: $mode")
            .setContentIntent(open(c)).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    fun update(c: Context, mode: String) = c.getSystemService(NotificationManager::class.java).notify(STATUS_ID, status(c, mode))

    fun alert(c: Context, id: Int, title: String, text: String) {
        c.app.store.log(Ev.ALERT, title)
        c.getSystemService(NotificationManager::class.java).notify(id, Notification.Builder(c, "alerts")
            .setSmallIcon(R.drawable.ic_note).setContentTitle(title).setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text)).setContentIntent(open(c)).setAutoCancel(true).build())
    }

    fun clear(c: Context, id: Int) = c.getSystemService(NotificationManager::class.java).cancel(id)
}
