package com.celeritas7.akatsuki.location.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.widget.TextView
import android.widget.ScrollView
import android.view.WindowInsets
import android.view.Gravity
import android.graphics.drawable.InsetDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.StateListDrawable
import android.graphics.drawable.ColorDrawable
import android.app.ActivityManager
import android.app.AlertDialog
import android.content.Intent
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

enum class Tab(val label: String) { TODAY("Today"), PLACES("Places"), SETTINGS("Settings"), LOG("Log") }

class MainActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var box: LinearLayout
    private lateinit var scroll: ScrollView
    private lateinit var foot: TextView
    private val tabs = linkedMapOf<Tab, TextView>()
    private var tab = Tab.TODAY
    // Only Today changes by itself. The others keep still while you read them.
    private val refresh = object : Runnable { override fun run() { if (tab == Tab.TODAY) draw(); main.postDelayed(this, 15_000) } }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        tab = Tab.entries[b?.getInt("tab") ?: 0]
        box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(8), dp(20), dp(20)) }
        scroll = ScrollView(this).apply { addView(box) }
        foot = TextView(this).apply { textSize = 13.5f; typeface = font(false); setTextColor(getColor(R.color.quiet)); setPadding(dp(20), dp(10), dp(20), dp(10)) }
        val bar = LinearLayout(this)
        for (t in Tab.entries) tabs[t] = TextView(this).apply {
            text = t.label; textSize = 14.5f; gravity = Gravity.CENTER; minHeight = dp(54)
            setOnClickListener { tab = t; draw(); scroll.scrollTo(0, 0) }
            bar.addView(this, LinearLayout.LayoutParams(0, -2, 1f))
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
            addView(foot); line(); addView(bar)
            setOnApplyWindowInsetsListener { v, i ->
                val e = i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                v.setPadding(e.left, e.top, e.right, e.bottom)
                i
            }
        })
        lightBarIcons()
    }

    override fun onSaveInstanceState(b: Bundle) { super.onSaveInstanceState(b); b.putInt("tab", tab.ordinal) }

    override fun onResume() {
        super.onResume()
        MainVisible.now = true
        if (app.prefs.recording) Control.start(this)
        draw()
        main.postDelayed(refresh, 15_000)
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
        val rows = health()
        box.removeAllViews()
        when (tab) {
            Tab.TODAY -> today(rows)
            Tab.PLACES -> places()
            Tab.SETTINGS -> settings(rows)
            Tab.LOG -> log()
        }
        val s = app.store
        val waiting = s.count(FixState.WAITING)
        foot.text = "Last check ${clockTime(s.get("last_fix"))} · " + if (waiting == 0) "all sent" else "$waiting waiting to be sent"
        tabs.forEach { (t, v) ->
            v.isSelected = t == tab
            v.typeface = font(t == tab)
            v.setTextColor(getColor(if (t == tab) R.color.out_text else R.color.quiet))
            v.foreground = if (t == tab) LayerDrawable(arrayOf(ColorDrawable(getColor(R.color.out)))).apply { setLayerGravity(0, Gravity.TOP); setLayerHeight(0, dp(2)) } else null
        }
    }

    // ---- Today

    private fun today(rows: List<Row>) {
        val s = app.store
        val now = System.currentTimeMillis()
        val on = app.prefs.recording
        box.addView(Switch(this).apply {
            text = if (on) "Recording" else "Recording is off"
            textSize = 15f; typeface = font(false); setTextColor(getColor(R.color.quiet))
            isChecked = on
            minHeight = dp(48)
            // Own pictures: the phone maker's switch may not be visible on this background.
            trackDrawable = StateListDrawable().apply {
                addState(intArrayOf(android.R.attr.state_checked), round(R.color.out, 13).apply { setSize(dp(46), dp(26)) })
                addState(intArrayOf(), round(R.color.off, 13).apply { setSize(dp(46), dp(26)) })
            }
            thumbDrawable = InsetDrawable(round(R.color.ink, 10).apply { setSize(dp(20), dp(20)) }, dp(3))
            setOnCheckedChangeListener { _, v -> Control.setRecording(this@MainActivity, v); draw() }
        })

        val midnight = LocalDate.now(TOKYO).atStartOfDay(TOKYO).toInstant().toEpochMilli()
        val places = s.places()
        val day = Today.build(s.fixes(midnight - 12 * HOUR), places, midnight, now) { a, b -> Alerts.reasonSoFar(this, a, b) }
        val last = day.lastOrNull()
        val open = rows.filter { it.needed && !it.ok }
        val blocked = open.firstOrNull { it.stops }
        when {
            !on -> head("Off", "Nothing is recorded until you switch it on.")
            blocked != null -> head("Not recording", blocked.bad + ".", blocked)
            last == null -> head("Starting", "Waiting for the first position.")
            last.kind == SegKind.GAP -> head("No position", "Nothing recorded since ${clockTime(last.from)}. Likely reason: ${last.text}.")
            last.kind == SegKind.PLACE -> head(last.text, "Here since ${since(last, midnight)}. ${pace()}")
            else -> {
                val what = if (last.kind == SegKind.STOP) "Stopped here for ${span(now - last.from)}." else "On the way since ${since(last, midnight)}."
                head(if (places.isEmpty()) (if (last.kind == SegKind.STOP) "Stopped" else "Moving") else "Out", "$what ${pace()}")
            }
        }
        if (on && blocked == null) open.firstOrNull()?.let { r ->
            box.text("⚠ Setup not finished: ${r.bad}", bold = true, top = 16, color = R.color.out_text)
            box.button(r.button, true, r.fix)
        }
        if (on && open.size > 1) box.text("${open.size - 1} more to fix, see Settings.", color = R.color.quiet, top = 8)
        if (places.isEmpty()) {
            box.text("Save your home and office while you are there. Only then can the app tell when you are out, and check often there.", top = 16)
            box.button("Save this place") { savePlace() }
        }

        box.addView(DayBar(this, day, midnight), LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(24) })
        box.addView(LinearLayout(this).apply {
            for ((k, t) in listOf(SegKind.PLACE to "Saved place", SegKind.MOVE to "Out", SegKind.GAP to "Not recorded")) {
                addView(Dot(context, k), LinearLayout.LayoutParams(dp(11), dp(11)).apply { gravity = Gravity.CENTER_VERTICAL; marginEnd = dp(6) })
                addView(TextView(context).apply { text = t; textSize = 13f; typeface = font(false); setTextColor(getColor(R.color.quiet)) },
                    LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(16) })
            }
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10); bottomMargin = dp(12) })

        day.reversed().forEachIndexed { i, g -> if (i > 0) box.line(); entry(g, i == 0 && g.kind == SegKind.STOP && places.isNotEmpty(), midnight) }
    }

    private fun head(big: String, small: String, fix: Row? = null) {
        box.text(big, 40f, true, 12).isAccessibilityHeading = true
        box.text(small, 16f, color = R.color.quiet)
        if (fix != null) box.button(fix.button, true, fix.fix)
    }

    private fun since(g: Seg, midnight: Long) = if (g.from <= midnight) "before midnight" else clockTime(g.from)

    private fun span(ms: Long): String {
        val m = ms / MINUTE
        return if (m < 60) "$m min" else "${m / 60} h" + if (m % 60 > 0) " ${m % 60}" else ""
    }

    private fun pace(): String {
        val label = app.store.lastEvent(Ev.MODE)?.detail
        val sec = (Timing.interval(Mode.entries.firstOrNull { it.label == label && it != Mode.OFF } ?: return "", app.prefs.settings) / 1000).toInt()
        return "Checking every " + (if (sec == 60) "minute" else if (sec % 60 == 0) "${sec / 60} minutes" else "$sec seconds") +
            (if (label == Mode.LOW_BATTERY.label) ", because the battery is low." else ".")
    }

    /** One line of the day: start, what, how long. */
    private fun entry(g: Seg, canSave: Boolean, midnight: Long) {
        fun small(t: String, size: Float, color: Int) = TextView(this).apply { text = t; textSize = size; typeface = font(false); setTextColor(getColor(color)) }
        box.addView(LinearLayout(this).apply {
            setPadding(0, dp(11), 0, dp(11))
            addView(small(if (g.from <= midnight) "00:00" else clockTime(g.from), 15f, R.color.quiet).apply { minWidth = dp(44) },
                LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(12) })
            addView(Dot(context, g.kind), LinearLayout.LayoutParams(dp(12), dp(12)).apply { topMargin = dp(5); marginEnd = dp(12) })
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                text(when (g.kind) { SegKind.PLACE -> g.text; SegKind.STOP -> "Stop"; SegKind.MOVE -> "On the way"; SegKind.GAP -> "Not recorded" }, 16f, top = 0)
                if (g.kind == SegKind.STOP) text("Not a saved place", 13.5f, top = 2, color = R.color.quiet)
                if (g.kind == SegKind.GAP) text(g.text.replaceFirstChar { it.uppercase() }, 13.5f, top = 2, color = R.color.quiet)
                if (canSave) button("Save this place") { savePlace() }
            }, LinearLayout.LayoutParams(0, -2, 1f))
            addView(small(span(g.to - g.from), 15f, R.color.ink), LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(8) })
        })
    }

    // ---- the other tabs

    private fun places() {
        box.text("Places", 28f, true, 12).isAccessibilityHeading = true
        box.text("At a saved place the app checks rarely. Everywhere else it checks often. Save only places where you stay long, such as home or the office, and not shops.", color = R.color.quiet)
        val all = app.store.places()
        if (all.isEmpty()) box.text("No places yet.", top = 20)
        else box.text("", 6f)
        for (p in all) {
            box.addView(LinearLayout(this).apply {
                gravity = Gravity.CENTER_VERTICAL
                isBaselineAligned = false
                setPadding(0, dp(8), 0, dp(8))
                addView(LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    text(p.name, 17f, top = 0); text("${p.radiusM} m around it", 13.5f, top = 0, color = R.color.quiet)
                }, LinearLayout.LayoutParams(0, -2, 1f))
                button("Remove") {
                    AlertDialog.Builder(this@MainActivity).setMessage("Remove ${p.name}?")
                        .setPositiveButton("Remove") { _, _ -> app.store.removePlace(p.id); Control.start(this@MainActivity, LocationService.FIX_NOW); draw() }.setNegativeButton("Cancel", null).show()
                }.apply { contentDescription = "Remove ${p.name}"; (layoutParams as LinearLayout.LayoutParams).topMargin = 0 }
            })
            box.line()
        }
        box.button("Save this place", true) { savePlace() }
        box.text("Stand at the place when you tap it. Places stay on this phone.", 13.5f, top = 8, color = R.color.quiet)
    }

    private fun settings(rows: List<Row>) {
        val s = app.store
        box.text("Settings", 28f, true, 12).isAccessibilityHeading = true
        box.button("Timings") { go(SettingsActivity::class.java) }
        box.button("Token") { go(TokenActivity::class.java) }
        if (app.prefs.recording) box.button("Check and send now") {
            Control.start(this, LocationService.FIX_NOW)
            Control.start(this, LocationService.SEND_NOW)
            Toast.makeText(this, "This can take up to a minute.", Toast.LENGTH_SHORT).show()
        }
        val hours = app.prefs.settings.plannedHours
        if (hours < MIN_PLANNED_HOURS) box.text("⚠ Your timings record only ${"%.1f".format(hours)} hours a day. Astrocyte needs at least 9.", top = 12)

        box.heading("Health check")
        if (rows.count { it.draw() } == 0) box.text("Everything the app can check is fine.")

        box.heading("Sending")
        box.text("Last sent: ${clockTime(s.get("last_sent"))}")
        val waiting = s.count(FixState.WAITING)
        box.text("Waiting on this phone: $waiting" + if (waiting > 0) " (oldest ${clockTime(s.oldestWaitingTime())})" else "")
        val old = s.count(FixState.TOO_OLD)
        if (old > 0) box.text("Too old, not accepted by Akatsuki (last 7 days): $old")
        val refused = s.count(FixState.REFUSED)
        if (refused > 0) box.text("Refused by the server (last 7 days): $refused")
        box.text("Version ${BuildConfig.VERSION_NAME}", 13f, top = 20, color = R.color.quiet)
    }

    private fun log() {
        val s = app.store
        val now = System.currentTimeMillis()
        box.text("Log", 28f, true, 12).isAccessibilityHeading = true
        box.button("Export the full log as a text file", true) {
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).setType("text/plain").addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_TITLE, "akatsuki-location-${LocalDate.now()}.txt"), 1)
        }
        box.text("The file contains no coordinates, no place names and no token.", 13.5f, top = 8, color = R.color.quiet)
        box.heading("Gaps in the last 7 days")
        val gaps = s.gaps(now - 7 * DAY)
        if (gaps.isEmpty()) box.text("No finished gap over 30 minutes.")
        for (g in gaps.take(30)) box.text(g.line(), top = 8)
        box.heading("Last 3 days")
        val events = s.events(now - 3 * DAY).takeLast(300).reversed()
        if (events.isEmpty()) box.text("Nothing yet.")
        for (e in events) box.text("${stamp(e.at)}  ${e.type.text}" + if (e.detail.isEmpty()) "" else ": ${e.detail}", 13f)
    }

    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        val uri = data?.data ?: return
        if (result != RESULT_OK) return
        val ok = try {
            contentResolver.openOutputStream(uri, "wt")!!.use { it.write(app.store.export().toByteArray()) }
            true
        } catch (_: Exception) { false }
        Toast.makeText(this, if (ok) "Log saved." else "The log could not be saved.", Toast.LENGTH_LONG).show()
    }

    // ---- what the phone allows

    /** [needed]: without it, recording in the background, sending or warning does not work. [stops]: nothing is recorded at all. */
    private inner class Row(val ok: Boolean, val good: String, val bad: String, val button: String, val needed: Boolean = false, val stops: Boolean = false, val fix: () -> Unit) {
        /** Returns true when this row is a problem. */
        fun draw(): Boolean {
            box.text((if (ok) "✓ " else "⚠ ") + if (ok) good else bad, bold = !ok, top = 8)
            if (!ok) box.button(button, onClick = fix)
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
            Row(fine, "Precise location allowed", "Location is not allowed yet. Choose \"Precise\" and \"While using the app\"", "Allow location", needed = true, stops = true) {
                ask(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            },
            if (fine) Row(Control.canLocateInBackground(this), "Location allowed all the time",
                "Location works only while the app is open. Choose \"Allow all the time\" on the next page", "Open permission page", needed = true, stops = true) {
                ask(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            } else null,
            Row(getSystemService(LocationManager::class.java).isLocationEnabled, "Phone location is on", "Phone location is switched off", "Open location settings", needed = true, stops = true) {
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
        AlertDialog.Builder(this).setTitle("Save this place").setMessage("For places where you stay long, such as home. At a saved place the app checks less often, so do not save shops.").setView(name).setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ ->
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                Toast.makeText(this, "Finding your position. Keep the app open.", Toast.LENGTH_LONG).show()
                Finder(this, main).find(false, { false }) { l ->
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    val ok = l != null && l.accuracy <= 60
                    if (ok) app.store.addPlace(name.text.toString().trim().ifEmpty { "Place" }, l!!.latitude, l.longitude, 100)
                    // A new fix now, so that the change counts at once and not at the next planned check.
                    if (ok) Control.start(this, LocationService.FIX_NOW)
                    Toast.makeText(this, if (ok) "Saved." else "The position is not exact enough. Try near a window.", Toast.LENGTH_LONG).show()
                    if (!isDestroyed) draw()
                }
            }.show()
    }
}
