package com.celeritas7.akatsuki.location.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.app.AlertDialog
import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.hardware.Sensor
import android.hardware.SensorManager
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.Toast
import com.celeritas7.akatsuki.location.*
import com.celeritas7.akatsuki.location.core.*
import java.time.LocalDate
import java.time.ZonedDateTime

class MainActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var box: LinearLayout
    private val refresh = object : Runnable { override fun run() { draw(); main.postDelayed(this, 15_000) } }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        box = column()
    }

    override fun onResume() {
        super.onResume()
        MainVisible.now = true
        if (app.prefs.recording) Control.start(this)
        refresh.run()
    }

    override fun onPause() {
        MainVisible.now = false
        main.removeCallbacks(refresh)
        super.onPause()
    }

    override fun onRequestPermissionsResult(code: Int, p: Array<String>, r: IntArray) = draw()

    private fun go(cls: Class<*>) = startActivity(Intent(this, cls))

    private fun open(action: String, withPackage: Boolean = false) {
        val i = Intent(action)
        if (withPackage) i.data = Uri.parse("package:$packageName")
        // Some phones miss some settings pages; the app's own page always exists.
        try { startActivity(i) } catch (_: Exception) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        }
    }

    private fun draw() {
        val s = app.store
        val now = System.currentTimeMillis()
        val set = app.prefs.settings
        box.removeAllViews()
        val rows = health()
        if (app.prefs.recording) setupWarning(rows.filter { it.needed && !it.ok })

        box.addView(Switch(this).apply {
            text = "Record my location"
            textSize = 18f
            isChecked = app.prefs.recording
            minHeight = dp(48)
            setOnCheckedChangeListener { _, on -> Control.setRecording(this@MainActivity, on); draw() }
        })
        val waiting = s.count(FixState.WAITING)
        box.text("Last fix: ${clockTime(s.get("last_fix"))}")
        box.text("Last sent: ${clockTime(s.get("last_sent"))}")
        box.text("Waiting on this phone: $waiting" + if (waiting > 0) " (oldest ${clockTime(s.oldestWaitingTime())})" else "")
        val old = s.count(FixState.TOO_OLD)
        if (old > 0) box.text("Too old, not accepted by Akatsuki (last 7 days): $old")
        val refused = s.count(FixState.REFUSED)
        if (refused > 0) box.text("Refused by the server (last 7 days): $refused")
        s.lastEvent(Ev.MODE)?.let { if (app.prefs.recording) box.text("Timing now: ${it.detail}") }

        box.heading("Health check")
        val problems = rows.count { it.draw() }
        if (problems == 0) box.text("Everything the app can check is fine.")

        box.heading("Fixes per hour today")
        val midnight = LocalDate.now(TOKYO).atStartOfDay(TOKYO).toInstant().toEpochMilli()
        val counts = IntArray(24)
        val times = s.fixTimes(midnight, midnight + DAY)
        for (t in times) counts[((t - midnight) / HOUR).toInt()]++
        box.addView(HourChart(this, counts, ZonedDateTime.now(TOKYO).hour))
        box.text("${times.size} fixes today")
        if (set.plannedHours < MIN_PLANNED_HOURS) box.text("⚠ Your timings record only ${"%.1f".format(set.plannedHours)} hours a day. Astrocyte needs at least 9.")

        box.heading("Gaps in the last 7 days")
        val last = maxOf(s.get("last_fix"), s.get("recording_since"))
        if (app.prefs.recording && last > 0 && now - last > GAP_MS) {
            val why = Alerts.reasonSoFar(this, last, now)
            box.text("Now: no fixes since ${clockTime(last)}. Likely reason: $why")
        }
        val gaps = s.gaps(now - 7 * DAY)
        if (gaps.isEmpty()) box.text("No finished gap over 30 minutes.")
        for (g in gaps.take(30)) box.text(g.line(), top = 8)

        box.heading("Saved places")
        box.text("At a saved place the app checks quietly with little battery. Stand there and tap the button. The place stays on this phone.")
        for (p in s.places()) box.button("${p.name} (${p.radiusM} m) · remove") {
            AlertDialog.Builder(this).setMessage("Remove ${p.name}?")
                .setPositiveButton("Remove") { _, _ -> s.removePlace(p.id); draw() }.setNegativeButton("Cancel", null).show()
        }
        box.button("Save this place") { savePlace() }

        box.heading("More")
        box.button("Timings") { go(SettingsActivity::class.java) }
        box.button("Token") { go(TokenActivity::class.java) }
        box.button("Log and export") { go(LogActivity::class.java) }
        if (app.prefs.recording) box.button("Take a fix and send now") {
            Control.start(this, LocationService.FIX_NOW)
            Control.start(this, LocationService.SEND_NOW)
            Toast.makeText(this, "This can take up to a minute.", Toast.LENGTH_SHORT).show()
        }
        box.text("Version ${BuildConfig.VERSION_NAME}", 12f, top = 16)
    }

    /** The switch can be on while the phone will not let the app work, so say that above the switch. */
    private fun setupWarning(open: List<Row>) {
        val first = open.firstOrNull() ?: return
        val inside = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(12))
            background = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(0x33C2410C); setStroke(dp(2), 0xFFC2410C.toInt()) }
        }
        inside.text("⚠ Setup not finished", 18f, true).isAccessibilityHeading = true
        inside.text("Recording is switched on, but it will not work properly yet.")
        for (r in open) inside.text("• ${r.bad}")
        inside.button(first.button, first.fix)
        box.addView(inside, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) })
    }

    /** [needed]: without it, recording in the background, sending or warning does not work. */
    private inner class Row(val ok: Boolean, val good: String, val bad: String, val button: String, val needed: Boolean = false, val fix: () -> Unit) {
        /** Returns true when this row is a problem. */
        fun draw(): Boolean {
            box.text((if (ok) "✓ " else "⚠ ") + if (ok) good else bad, bold = !ok, top = 8)
            if (!ok) box.button(button, fix)
            return !ok
        }
    }

    @SuppressLint("BatteryLife") // Not a Play Store app, and recording in the background is its whole purpose.
    private fun health(): List<Row> {
        val power = getSystemService(PowerManager::class.java)
        val fine = Control.canLocate(this)
        return listOfNotNull(
            Row(app.token.exists && app.store.get("blocked") == 0L, "Token saved",
                if (app.token.exists) "The server refused the token. Sending has stopped." else "No token yet", "Enter token", needed = true) { go(TokenActivity::class.java) },
            Row(app.prefs.timingsSaved, "Timings checked", "Enter your own commute times", "Open timings") { go(SettingsActivity::class.java) },
            Row(fine, "Precise location allowed", "Location is not allowed yet. Choose \"Precise\" and \"While using the app\"", "Allow location", needed = true) {
                ask(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            },
            if (fine) Row(Control.canLocateInBackground(this), "Location allowed all the time",
                "Location works only while the app is open. Choose \"Allow all the time\" on the next page", "Open permission page", needed = true) {
                ask(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            } else null,
            Row(getSystemService(LocationManager::class.java).isLocationEnabled, "Phone location is on", "Phone location is switched off", "Open location settings", needed = true) {
                open(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            },
            Row(Control.granted(this, Manifest.permission.POST_NOTIFICATIONS), "Notifications allowed",
                "Notifications are blocked, so the app cannot warn you", "Allow notifications", needed = true) { ask(Manifest.permission.POST_NOTIFICATIONS) },
            Row(power.isIgnoringBatteryOptimizations(packageName), "Battery optimisation is off for this app",
                "Battery optimisation is on. Android will pause this app", "Switch it off", needed = true) { open(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, true) },
            Row(!getSystemService(ActivityManager::class.java).isBackgroundRestricted, "Background use is not restricted",
                "This app is restricted in the background. Choose \"Unrestricted\" or \"Allow background activity\"", "Open app page", needed = true) { open(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, true) },
            Row(packageManager.isAutoRevokeWhitelisted, "Permissions are not removed when unused",
                "Android may remove permissions if you do not open the app for months. Switch off \"Manage app if unused\"", "Open app page") { open(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, true) },
            Row(!power.isPowerSaveMode, "Battery saver is off", "Battery saver is on. It can delay fixes", "Open battery saver") { open(Settings.ACTION_BATTERY_SAVER_SETTINGS) },
            Row(app.prefs.brandChecked, "You have checked the phone maker's own battery settings",
                "The app cannot read ${Build.MANUFACTURER}'s own battery settings. Check auto launch and background activity by hand (see the install guide)", "Check them") {
                AlertDialog.Builder(this).setTitle("${Build.MANUFACTURER} settings")
                    .setMessage("On the next page open Battery usage. Allow background activity and, if it is there, auto launch. Then lock the app in the recent apps screen.")
                    .setPositiveButton("Open the page") { _, _ -> open(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, true) }
                    .setNegativeButton("I have done this") { _, _ -> app.prefs.brandChecked = true; draw() }.show()
            },
            if (getSystemService(SensorManager::class.java).getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION) == null)
                Row(false, "", "This phone has no motion sensor of the needed kind. Leaving a place is noticed only at the next planned fix", "OK") {} else null,
        )
    }

    private fun ask(vararg p: String) {
        // After two refusals Android no longer shows the question, so offer the settings page as well.
        if (p.none { shouldShowRequestPermissionRationale(it) } && getPreferences(MODE_PRIVATE).getBoolean(p[0], false))
            open(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, true)
        else {
            getPreferences(MODE_PRIVATE).edit().putBoolean(p[0], true).apply()
            requestPermissions(arrayOf(*p), 1)
        }
    }

    private fun savePlace() {
        if (!Control.canLocate(this)) { Toast.makeText(this, "Allow location first.", Toast.LENGTH_LONG).show(); return }
        val name = EditText(this).apply { hint = "Name, for example Home"; setSingleLine() }
        AlertDialog.Builder(this).setTitle("Save this place").setView(name).setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ ->
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                Toast.makeText(this, "Finding your position. Keep the app open.", Toast.LENGTH_LONG).show()
                Finder(this, main).find(false, { false }) { l ->
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    val ok = l != null && l.accuracy <= 60
                    if (ok) app.store.addPlace(name.text.toString().trim().ifEmpty { "Place" }, l!!.latitude, l.longitude, 100)
                    Toast.makeText(this, if (ok) "Saved." else "The position is not exact enough. Try near a window.", Toast.LENGTH_LONG).show()
                    if (!isDestroyed) draw()
                }
            }.show()
    }
}
