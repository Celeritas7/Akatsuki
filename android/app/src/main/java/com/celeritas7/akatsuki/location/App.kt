package com.celeritas7.akatsuki.location

import android.app.Application
import android.content.Context
import com.celeritas7.akatsuki.location.core.Settings
import com.celeritas7.akatsuki.location.core.Window

class App : Application() {
    val store by lazy { Store(this) }
    val token by lazy { TokenStore(this) }
    val prefs by lazy { Prefs(this) }

    override fun onCreate() {
        super.onCreate()
        Notices.channels(this)
    }
}

val Context.app: App get() = applicationContext as App

class Prefs(context: Context) {
    private val p = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    /** The main switch. */
    var recording: Boolean
        get() = p.getBoolean("recording", false)
        set(v) { p.edit().putBoolean("recording", v).commit() }

    /** You have looked at the timings at least once. */
    val timingsSaved: Boolean get() = p.contains("stillMin")
    var brandChecked: Boolean
        get() = p.getBoolean("brandChecked", false)
        set(v) { p.edit().putBoolean("brandChecked", v).apply() }

    private fun window(k: String, d: Window) = Window(p.getInt("${k}From", d.startMin), p.getInt("${k}To", d.endMin))

    var settings: Settings
        get() {
            val d = Settings()
            return Settings(
                window("commute1", d.commute1), window("commute2", d.commute2), p.getInt("commuteSec", d.commuteSec), p.getInt("outSec", d.outSec),
                p.getInt("stillMin", d.stillMin), window("night", d.night), p.getInt("nightMin", d.nightMin),
                p.getBoolean("nightOn", d.nightOn), p.getInt("lowBatteryPct", d.lowBatteryPct), p.getInt("stillAfterMin", d.stillAfterMin),
            ).clamped()
        }
        set(raw) {
            val s = raw.clamped()
            p.edit().apply {
                for ((k, w) in listOf("commute1" to s.commute1, "commute2" to s.commute2, "night" to s.night)) {
                    putInt("${k}From", w.startMin); putInt("${k}To", w.endMin)
                }
                putInt("commuteSec", s.commuteSec); putInt("outSec", s.outSec); putInt("stillMin", s.stillMin); putInt("nightMin", s.nightMin)
                putBoolean("nightOn", s.nightOn); putInt("lowBatteryPct", s.lowBatteryPct); putInt("stillAfterMin", s.stillAfterMin)
            }.commit()
        }
}
