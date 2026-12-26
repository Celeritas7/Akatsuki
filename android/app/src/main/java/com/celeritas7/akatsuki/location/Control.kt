package com.celeritas7.akatsuki.location

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.PowerManager
import android.os.SystemClock
import com.celeritas7.akatsuki.location.core.*

/** Starting, stopping and waking the service, from wherever that is needed. */
object Control {
    fun granted(c: Context, p: String) = c.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    fun canLocate(c: Context) = granted(c, Manifest.permission.ACCESS_FINE_LOCATION)
    fun canLocateInBackground(c: Context) = canLocate(c) && granted(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION)

    fun setRecording(c: Context, on: Boolean) {
        if (c.app.prefs.recording == on) return
        c.app.prefs.recording = on
        c.app.store.log(if (on) Ev.TRACKING_ON else Ev.TRACKING_OFF)
        if (on) {
            c.app.store.set("recording_since", System.currentTimeMillis())
            start(c)
        } else {
            alarms(c).cancel(wakeIntent(c))
            c.getSystemService(JobScheduler::class.java).cancel(JOB)
            c.stopService(Intent(c, LocationService::class.java))
        }
    }

    /** True when Android accepted the start. */
    fun start(c: Context, action: String? = null): Boolean {
        if (!c.app.prefs.recording) return false
        watchdog(c)
        val s = c.app.store
        // Android refuses a location service without the permission, so say so instead of crashing.
        if (!canLocate(c) || (!LocationService.running && !MainVisible.now && !canLocateInBackground(c))) {
            permissionLost(c)
            return false
        }
        // Keeps the phone awake between the alarm and the moment the service takes over.
        c.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akatsuki:start").acquire(15_000)
        return try {
            c.startForegroundService(Intent(c, LocationService::class.java).setAction(action))
            true
        } catch (e: Exception) {
            s.log(Ev.ERROR, "Android did not allow the service to start (${e.javaClass.simpleName})")
            false
        }
    }

    fun permissionLost(c: Context) {
        val s = c.app.store
        if (s.lastEvent(Ev.PERMISSION_LOST, Ev.PERMISSION_OK)?.type == Ev.PERMISSION_LOST) return
        s.log(Ev.PERMISSION_LOST)
        Notices.alert(c, Notices.SETUP, "Location permission is missing", "Open the app and choose \"Allow all the time\". Nothing is recorded until then.")
    }

    fun alarms(c: Context): AlarmManager = c.getSystemService(AlarmManager::class.java)
    fun wakeIntent(c: Context): PendingIntent =
        PendingIntent.getBroadcast(c, 0, Intent(c, StartReceiver::class.java).setAction(WAKE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Set again after every fix. If Android kills the app, this alarm also brings it back. */
    fun wakeIn(c: Context, ms: Long) {
        val at = SystemClock.elapsedRealtime() + ms
        val am = alarms(c)
        if (am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, wakeIntent(c))
        else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, wakeIntent(c))
    }

    /** A second safety net that does not depend on the alarm. */
    private fun watchdog(c: Context) {
        val js = c.getSystemService(JobScheduler::class.java)
        if (js.getPendingJob(JOB) != null) return
        js.schedule(JobInfo.Builder(JOB, ComponentName(c, WatchdogJob::class.java)).setPeriodic(15 * MINUTE).setPersisted(true).build())
    }

    const val WAKE = "com.celeritas7.akatsuki.location.WAKE"
    private const val JOB = 1
}

/** Whether a screen of the app is open: only then may the service start without "Allow all the time". */
object MainVisible { @Volatile var now = false }

class StartReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.action == Intent.ACTION_MY_PACKAGE_REPLACED) c.app.store.log(Ev.APP_UPDATED, "now version ${BuildConfig.VERSION_NAME}")
        Control.start(c)
    }
}

class WatchdogJob : JobService() {
    override fun onStartJob(p: JobParameters): Boolean {
        val due = app.store.get("due")
        if (!LocationService.running || System.currentTimeMillis() > due + 2 * MINUTE) Control.start(this)
        Alerts.check(this)
        return false
    }
    override fun onStopJob(p: JobParameters) = false
}

object Alerts {
    /** One alert per silence. Called from the service and from the watchdog. */
    @Synchronized fun check(c: Context, now: Long = System.currentTimeMillis()) {
        if (!c.app.prefs.recording) return
        val s = c.app.store
        val set = c.app.prefs.settings
        val since = s.get("recording_since")
        val fix = maxOf(s.get("last_fix"), since)
        val sent = maxOf(s.get("last_sent"), since)
        if (s.get("alert_fix") != fix && AlertPolicy.noFix(now, fix, set)) {
            s.set("alert_fix", fix)
            Notices.alert(c, Notices.NO_FIX, "No position since ${clockTime(fix)}", "Likely reason: ${reasonSoFar(c, fix, now)}. Open the app to see the health check.")
        }
        if (s.get("alert_send") != sent && AlertPolicy.noSend(now, sent, set)) {
            s.set("alert_send", sent)
            Notices.alert(c, Notices.NO_SEND, "Nothing sent to Akatsuki since ${clockTime(sent)}",
                "${s.count(FixState.WAITING)} fixes are waiting on the phone. Likely reason: ${GapReason.notSent(sent, now, s.events(sent))}.")
        }
    }

    fun reasonSoFar(c: Context, from: Long, now: Long): String =
        GapReason.notRecorded(from, now, c.app.store.events(from - 14 * DAY), c.app.prefs.settings)
}
