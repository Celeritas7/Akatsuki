package com.celeritas7.akatsuki.location

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Handler
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings.Global
import com.celeritas7.akatsuki.location.core.*
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/** The working part of the service. Everything here runs on [handler]'s thread, except sending ([net]). */
class Engine(private val c: Context, private val handler: Handler, private val net: ScheduledExecutorService, private val rearm: () -> Unit) {
    private val s = c.app.store
    private val power = c.getSystemService(PowerManager::class.java)
    private val location = c.getSystemService(LocationManager::class.java)
    private val movement = Movement { s.places() }
    private val finder = Finder(c, handler)
    private val awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akatsuki:fix").apply { setReferenceCounted(false) }
    private val sendLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akatsuki:send").apply { setReferenceCounted(false) }
    private var busy = false
    private var stopped = false
    private var lowBattery = false
    private var due = 0L
    var modeText = "starting"; private set
    private val tick = Runnable { wake(false) }

    // ---- start and stop

    /** Works out what happened since the app last ran, before the first new fix. */
    fun begin() {
        val now = System.currentTimeMillis()
        val alive = s.get("alive")
        val boots = Global.getInt(c.contentResolver, Global.BOOT_COUNT, 0).toLong()
        val rebooted = s.get("boots") != 0L && s.get("boots") != boots
        if (rebooted) s.log(Ev.BOOT, at = now - SystemClock.elapsedRealtime())
        s.set("boots", boots)

        val seen = s.get("exit_seen")
        val exits = c.getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(null, 0, 20)
            .filter { it.timestamp > seen }.sortedBy { it.timestamp }
        val first = exits.firstOrNull { it.timestamp >= alive - MINUTE }
        val cleanStop = s.get("clean_stop") == 1L
        if (alive > 0 && !rebooted && !cleanStop) {
            // Without a stop time from Android, the last sign of life is the best start of the silence.
            val from = maxOf(first?.timestamp ?: alive, alive)
            s.log(Ev.APP_DEAD, first?.let { "Android stopped the app: ${exitText(it)}" }.orEmpty(), now, from)
        } else if (first != null && !cleanStop) {
            s.log(Ev.APP_DEAD, "Android stopped the app: ${exitText(first)}", first.timestamp)
        }
        exits.lastOrNull()?.let { s.set("exit_seen", it.timestamp) }
        s.set("clean_stop", 0)
        s.set("alive", now)
        s.log(Ev.SERVICE_START)
        states()
        s.cleanUp(now)
    }

    fun end(byUser: Boolean) {
        stopped = true
        handler.removeCallbacksAndMessages(null)
        finder.cancel()
        s.log(Ev.SERVICE_STOP)
        if (byUser) s.set("clean_stop", 1)
        if (awake.isHeld) awake.release()
        if (sendLock.isHeld) sendLock.release()
    }

    // ---- phone state, logged only when it changes

    private fun flip(on: Boolean, onEv: Ev, offEv: Ev, detail: String = "", quietFirst: Boolean = true) {
        val last = s.lastEvent(onEv, offEv)?.type
        if (last == (if (on) onEv else offEv)) return
        if (last == null && !on && quietFirst) return
        s.log(if (on) onEv else offEv, detail)
    }

    fun states() {
        flip(!location.isLocationEnabled, Ev.LOCATION_OFF, Ev.LOCATION_ON)
        flip(power.isPowerSaveMode, Ev.SAVER_ON, Ev.SAVER_OFF)
        flip(power.isDeviceIdleMode, Ev.DOZE_ON, Ev.DOZE_OFF)
        if (Control.canLocateInBackground(c)) flip(false, Ev.PERMISSION_LOST, Ev.PERMISSION_OK) else Control.permissionLost(c)

        val exempt = power.isIgnoringBatteryOptimizations(c.packageName)
        val was = s.lastEvent(Ev.BATTERY_EXEMPT_OK, Ev.BATTERY_EXEMPT_LOST)?.type
        if (exempt && was != Ev.BATTERY_EXEMPT_OK) s.log(Ev.BATTERY_EXEMPT_OK)
        if (!exempt && was == Ev.BATTERY_EXEMPT_OK) {
            s.log(Ev.BATTERY_EXEMPT_LOST)
            Notices.alert(c, Notices.SETUP, "The battery setting was changed back", "The phone may now stop this app. Open the app and switch battery optimisation off again.")
        }

        val bm = c.getSystemService(BatteryManager::class.java)
        val pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val limit = c.app.prefs.settings.lowBatteryPct
        val low = !bm.isCharging && pct in 0..(if (lowBattery) limit + 3 else limit) && limit > 0
        if (low != lowBattery) {
            lowBattery = low
            s.log(if (low) Ev.LOW_BATTERY else Ev.BATTERY_OK, "$pct %")
        }
    }

    // ---- taking fixes

    /** [force] true: take a fix even if the next one is not due yet. */
    fun wake(force: Boolean) {
        if (stopped) return
        val now = System.currentTimeMillis()
        val planned = s.get("due")
        // Only while the app was alive: a dead app is logged by begin().
        if (due != 0L && planned != 0L && now - planned > 5 * MINUTE) s.log(Ev.LATE, "planned for ${clockTime(planned)}", now, planned)
        s.set("alive", now)
        states()
        val plan = plan(now)
        if (plan.mode == Mode.OFF) return schedule(plan, now)
        if (busy) return
        if (!force && due != 0L && now < due - 5_000) return schedule(Plan(plan.mode, due - now), now)
        if (!location.isLocationEnabled || !Control.canLocate(c)) return finish(null)
        busy = true
        awake.acquire(2 * MINUTE)
        val place = s.places().firstOrNull { it.id == movement.placeId }
        finder.find(lowPowerFirst = !movement.moving, goodEnough = { p -> if (place != null) place.check(p) == Where.INSIDE else p.accM <= 60 }) { finish(it) }
    }

    fun motion() {
        val now = System.currentTimeMillis()
        val already = movement.active(now) || movement.out(now)
        movement.onMotionSensor(now)
        if (!already) look(now, Ev.MOTION)
    }

    /** Leaving home usually ends its Wi-Fi within a minute or two. This costs nothing and needs no sensor. */
    fun wifiLost() {
        val now = System.currentTimeMillis()
        if (movement.placeId == null || movement.active(now)) return
        movement.onLeaveHint(now)
        look(now, Ev.WIFI_LOST)
    }

    private fun look(now: Long, why: Ev) {
        if (stopped) return
        if (Timing.mode(now, c.app.prefs.settings, moving = false, lowBattery = lowBattery) == Mode.OFF) return
        s.log(why)
        if (lowBattery) return
        awake.acquire(2 * MINUTE)
        // At once, so that the last point inside a place is as late as possible.
        wake(true)
    }

    private fun finish(l: Location?) {
        if (stopped) return
        busy = false
        val now = System.currentTimeMillis()
        if (l != null) record(l, now)
        else if (location.isLocationEnabled && Control.canLocate(c)) s.log(Ev.NO_FIX)
        schedule(plan(now), now)
        if (!movement.active(now) && !movement.out(now)) rearm()
        send()
        Alerts.check(c, now)
        if (now - s.get("cleaned") > DAY) { s.cleanUp(now); s.set("cleaned", now) }
    }

    private fun record(l: Location, now: Long) {
        val t = now - (SystemClock.elapsedRealtimeNanos() - l.elapsedRealtimeNanos) / 1_000_000
        val last = s.get("last_fix")
        if (last - t > 2 * MINUTE) s.log(Ev.CLOCK, "was moved back")
        else if (t - last < 1000) return
        s.addFix(t, l.latitude, l.longitude, Math.round(l.accuracy))
        s.set("last_fix", t)
        Notices.clear(c, Notices.NO_FIX)
        if (l.accuracy > 150) {
            val poor = s.lastEvent(Ev.POOR_FIX)?.at ?: 0
            if (now - poor > HOUR) s.log(Ev.POOR_FIX, "${Math.round(l.accuracy)} m. Akatsuki ignores this for stays")
        }
        movement.onFix(now, Point(l.latitude, l.longitude, l.accuracy), if (l.hasSpeed()) l.speed else null, c.app.prefs.settings.stillAfterMin)

        // A silence that began before recording was switched on is not a gap of this app.
        val from = maxOf(last, if (last == 0L) t else s.get("recording_since").coerceAtMost(t))
        if (last > 0 && t - from > GAP_MS) {
            val g = Gap(GapKind.NOT_RECORDED, from, t, Alerts.reasonSoFar(c, from, t))
            s.addGap(g)
            if (AlertPolicy.noFix(t, from, c.app.prefs.settings)) Notices.alert(c, Notices.GAP, "Recording was interrupted", g.line())
        }
    }

    private fun plan(now: Long) = Timing.plan(now, c.app.prefs.settings, movement.active(now), lowBattery, movement.out(now))

    private fun schedule(p: Plan, now: Long) {
        if (stopped) return
        if (p.mode.label != modeText) {
            modeText = p.mode.label
            s.log(Ev.MODE, p.mode.label)
        }
        due = now + p.delayMs
        s.set("due", due)
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, p.delayMs)
        if (p.mode == Mode.COMMUTE || p.mode == Mode.OUT) {
            // Doze lets an alarm through only every nine minutes, so stay awake; the alarm is the backup.
            awake.acquire(p.delayMs + MINUTE)
            Control.wakeIn(c, p.delayMs + 30_000)
        } else {
            Control.wakeIn(c, p.delayMs)
            if (awake.isHeld) awake.release()
        }
        Notices.update(c, modeText)
    }

    // ---- sending

    private val http = Http(c)
    @Volatile private var nextTry = 0L
    private val sender = Sender(s, { f ->
        c.app.token.read()?.let { http.send(f, it) } ?: Reply.Http(401)
    }, System::currentTimeMillis, onSent = ::sent, onTooOld = { s.log(Ev.TOO_OLD, "$it fixes older than 1 day") },
        onRefused = { f, code -> s.log(Ev.REFUSED, "fix of ${stamp(f.t)}, code $code") })

    /** [now] true: the network just came back, or a new token was saved. */
    fun send(now: Boolean = false) {
        if (!stopped) net.execute {
            try { sendNow(now) } catch (e: Exception) { s.log(Ev.ERROR, "sending failed (${e.javaClass.simpleName})") }
        }
    }

    private fun sendNow(now: Boolean) {
        if (stopped) return
        if (s.get("blocked") == 1L) {
            val old = s.markTooOld(System.currentTimeMillis() - Sender.ACCEPTED_MS)
            if (old > 0) s.log(Ev.TOO_OLD, "$old fixes older than 1 day")
            return
        }
        if (now) sender.resetBackoff() else if (System.currentTimeMillis() < nextTry) return
        if (s.oldestWaitingTime() == 0L) return
        sendLock.acquire(5 * MINUTE)
        try {
            when (val r = sender.run()) {
                SendResult.Empty -> nextTry = 0
                SendResult.WrongToken -> {
                    s.set("blocked", 1)
                    s.log(Ev.WRONG_TOKEN)
                    Notices.alert(c, Notices.TOKEN, "The Akatsuki token is wrong or missing", "Sending has stopped. Your fixes stay on the phone. Open the app and enter the token again.")
                }
                is SendResult.Retry -> {
                    nextTry = System.currentTimeMillis() + r.afterMs
                    failed(r.why)
                    net.schedule({ send() }, r.afterMs + 500, TimeUnit.MILLISECONDS)
                }
            }
        } finally {
            if (sendLock.isHeld) sendLock.release()
            handler.post { if (!stopped) Notices.update(c, modeText) }
        }
    }

    private fun failed(why: Reply) {
        val type = if (why is Reply.NoNetwork) Ev.NO_NETWORK else Ev.SERVER_ERROR
        val last = s.lastEvent(Ev.NO_NETWORK, Ev.SERVER_ERROR, Ev.NETWORK_OK)
        // One line when the trouble starts or changes, then one an hour.
        if (last?.type == type && System.currentTimeMillis() - last.at < HOUR) return
        s.log(type, when {
            why !is Reply.Http -> ""
            why.code == 0 -> "no answer"
            else -> "code ${why.code}"
        })
    }

    private fun sent(f: Fix) {
        val now = System.currentTimeMillis()
        val last = s.get("last_sent")
        s.set("last_sent", now)
        if (s.lastEvent(Ev.NO_NETWORK, Ev.SERVER_ERROR, Ev.NETWORK_OK)?.type in setOf(Ev.NO_NETWORK, Ev.SERVER_ERROR)) s.log(Ev.NETWORK_OK, "sending works again")
        Notices.clear(c, Notices.NO_SEND)
        val from = maxOf(last, s.get("recording_since"))
        if (now - from > GAP_MS && now - f.t > GAP_MS) s.addGap(Gap(GapKind.NOT_SENT, from, now, GapReason.notSent(from, now, s.events(from))))
        val off = http.clockOffMs
        val warned = s.lastEvent(Ev.CLOCK)?.at ?: 0
        if (Math.abs(off) > 4 * MINUTE && now - warned > DAY) s.log(Ev.CLOCK, "differs from the server by ${off / MINUTE} min. Akatsuki ignores fixes from the future")
    }

    companion object {
        fun exitText(e: ApplicationExitInfo): String {
            val what = when (e.reason) {
                ApplicationExitInfo.REASON_USER_REQUESTED -> "stopped by hand or by the phone's app manager"
                ApplicationExitInfo.REASON_USER_STOPPED -> "this phone user was stopped"
                ApplicationExitInfo.REASON_LOW_MEMORY -> "the phone was short of memory"
                ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "it used too much battery or processor time"
                ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "a permission was changed"
                ApplicationExitInfo.REASON_CRASH, ApplicationExitInfo.REASON_CRASH_NATIVE -> "the app crashed"
                ApplicationExitInfo.REASON_ANR -> "the app did not respond"
                ApplicationExitInfo.REASON_FREEZER -> "it was frozen in the background"
                ApplicationExitInfo.REASON_PACKAGE_UPDATED -> "the app was updated"
                ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE -> "the app was disabled or changed"
                ApplicationExitInfo.REASON_SIGNALED -> "ended by signal ${e.status}"
                ApplicationExitInfo.REASON_EXIT_SELF -> "the app closed itself"
                ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "something it depends on stopped"
                ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "it could not start"
                else -> "no clear reason (Android code ${e.reason})"
            }
            // The phone maker's own words, for example the name of its battery manager.
            val note = e.description?.take(120)?.replace('\n', ' ')
            return if (note.isNullOrBlank()) what else "$what [$note]"
        }
    }
}
