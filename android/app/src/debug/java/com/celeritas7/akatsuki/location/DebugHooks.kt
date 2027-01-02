package com.celeritas7.akatsuki.location

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.celeritas7.akatsuki.location.core.Ev

/** Test build only: the emulator test points the app at a fake server on the test machine. */
object DebugHooks {
    private fun p(c: Context) = c.getSharedPreferences("debug", Context.MODE_PRIVATE)
    fun endpoint(c: Context): String? = p(c).getString("endpoint", null)
    fun setEndpoint(c: Context, v: String) { p(c).edit().putString("endpoint", v).commit() }
}

/** Only `adb shell` holds the DUMP permission that this receiver asks for. */
class DebugReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        i.getStringExtra("endpoint")?.let { DebugHooks.setEndpoint(c, it) }
        i.getStringExtra("token")?.let { c.app.token.save(it); c.app.store.set("blocked", 0) }
        if (i.hasExtra("recording")) Control.setRecording(c, i.getBooleanExtra("recording", false))
        if (i.getBooleanExtra("fix", false)) Control.start(c, LocationService.FIX_NOW)
        if (i.getBooleanExtra("place", false)) c.app.store.addPlace("Far away", 11.0, 150.0, 100)
        i.getStringExtra("note")?.let { c.app.store.log(Ev.ERROR, "test: $it") }
    }
}
