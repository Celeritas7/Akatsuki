package com.celeritas7.akatsuki.location.ui

import android.app.Activity
import android.app.AlertDialog
import android.app.TimePickerDialog
import android.os.Bundle
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.Toast
import com.celeritas7.akatsuki.location.Control
import com.celeritas7.akatsuki.location.app
import com.celeritas7.akatsuki.location.core.MIN_PLANNED_HOURS
import com.celeritas7.akatsuki.location.core.Settings
import com.celeritas7.akatsuki.location.core.Window

class SettingsActivity : Activity() {
    private lateinit var box: LinearLayout
    private lateinit var s: Settings
    private val numbers = mutableListOf<() -> Unit>()

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        s = app.prefs.settings
        box = column()
        box.text("All times are Tokyo time.")
        box.heading("Commute, Monday to Friday")
        box.text("Public holidays count as weekdays. To switch one off, give it the same start and end.")
        window("Morning", { s.commute1 }) { s = s.copy(commute1 = it) }
        window("Evening", { s.commute2 }) { s = s.copy(commute2 = it) }
        number("A fix every … seconds (60 to 120)", s.commuteSec, 60..120) { s = s.copy(commuteSec = it) }
        box.heading("Out")
        box.text("Used when you are away from all your saved places, also while you stand in a shop. After an hour at one spot the app slows down until you move on.")
        number("A fix every … seconds (30 to 120)", s.outSec, 30..120) { s = s.copy(outSec = it) }
        number("Without saved places: still again after … minutes without moving (2 to 15)", s.stillAfterMin, 2..15) { s = s.copy(stillAfterMin = it) }
        box.heading("Still")
        number("A fix every … minutes (5 to 15)", s.stillMin, 5..15) { s = s.copy(stillMin = it) }
        box.heading("Night")
        window("Night", { s.night }) { s = s.copy(night = it) }
        number("A fix every … minutes (5 to 20)", s.nightMin, 5..20) { s = s.copy(nightMin = it) }
        box.addView(Switch(this).apply {
            text = "Record at night"; textSize = 15f; minHeight = dp(48); isChecked = s.nightOn
            setOnCheckedChangeListener { _, on -> s = s.copy(nightOn = on) }
        })
        box.text("If you switch nights off, nothing is recorded in those hours, even when you move, and Akatsuki ends your stay at home.")
        box.heading("Battery")
        number("Use the still timing below … % (0 = never)", s.lowBatteryPct, 0..90) { s = s.copy(lowBatteryPct = it) }
        box.button("Save") { save() }
    }

    private fun save() {
        try { numbers.forEach { it() } } catch (e: IllegalArgumentException) {
            Toast.makeText(this, e.message, Toast.LENGTH_LONG).show(); return
        }
        if (s.plannedHours < MIN_PLANNED_HOURS) AlertDialog.Builder(this)
            .setMessage("With these times only ${"%.1f".format(s.plannedHours)} hours a day are recorded. Astrocyte needs at least 9 for a full day's reading.")
            .setPositiveButton("Save anyway") { _, _ -> store() }.setNegativeButton("Change", null).show()
        else store()
    }

    private fun store() {
        app.prefs.settings = s
        // A new fix now makes the service plan with the new timings.
        if (app.prefs.recording) Control.start(this, com.celeritas7.akatsuki.location.LocationService.FIX_NOW)
        finish()
    }

    private fun hm(m: Int) = "%02d:%02d".format(m / 60, m % 60)

    private fun window(name: String, get: () -> Window, set: (Window) -> Unit) {
        fun pick(start: Boolean, label: () -> String) {
            lateinit var b: android.widget.Button
            b = box.button(label()) {
                val m = if (start) get().startMin else get().endMin
                TimePickerDialog(this, { _, h, min ->
                    val v = h * 60 + min
                    set(if (start) get().copy(startMin = v) else get().copy(endMin = v))
                    b.text = label()
                }, m / 60, m % 60, true).show()
            }
        }
        pick(true) { "$name from ${hm(get().startMin)}" }
        pick(false) { "$name to ${hm(get().endMin)}" }
    }

    private fun number(label: String, value: Int, range: IntRange, set: (Int) -> Unit) {
        box.text(label, top = 10)
        val e = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER; setText("$value"); contentDescription = label }
        box.addView(e, LinearLayout.LayoutParams(dp(100), -2))
        numbers += {
            val v = e.text.toString().toIntOrNull()
            require(v != null && v in range) { "$label: enter ${range.first} to ${range.last}" }
            set(v)
        }
    }
}
