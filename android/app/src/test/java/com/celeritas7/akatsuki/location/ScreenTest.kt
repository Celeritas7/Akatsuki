package com.celeritas7.akatsuki.location

import android.Manifest
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import com.celeritas7.akatsuki.location.core.*
import com.celeritas7.akatsuki.location.ui.MainActivity
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Draws the real screens. The pictures go to build/screens. Positions are made up, in the middle of the ocean. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w384dp-h832dp-xhdpi")
class ScreenTest {
    private val c = RuntimeEnvironment.getApplication() as App
    private val now = System.currentTimeMillis()
    private fun fix(minAgo: Int, m: Double) { c.store.addFix(now - minAgo * MINUTE, 10.0 + m / 111_195, 150.0, 10); c.store.set("last_fix", now - minAgo * MINUTE) }

    @Before fun allowed() {
        shadowOf(c).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_BACKGROUND_LOCATION, Manifest.permission.POST_NOTIFICATIONS)
        c.getSystemService(android.location.LocationManager::class.java).let { shadowOf(it).setLocationEnabled(true) }
        shadowOf(c.getSystemService(android.os.PowerManager::class.java)).setIgnoringBatteryOptimizations(c.packageName, true)
        c.prefs.recording = true
    }

    private fun texts(v: View): List<String> = when (v) {
        is TextView -> listOf(v.text.toString())
        is ViewGroup -> (0 until v.childCount).flatMap { texts(v.getChildAt(it)) }
        else -> emptyList()
    }
    private fun find(v: View, t: String): View? = if (v is TextView && v.text.toString() == t) v else (v as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { find(g.getChildAt(it), t) } }

    private fun show(name: String, tab: String = "Today"): List<String> {
        val a = Robolectric.buildActivity(MainActivity::class.java).setup().get()
        val root = a.window.decorView
        find(root, tab)!!.performClick()
        val w = 768; val h = 1664
        root.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
        root.layout(0, 0, w, h)
        val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(b))
        File("build/screens").apply { mkdirs() }.resolve("$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
        return texts(root)
    }

    private fun trip() {
        c.store.addPlace("Home", 10.0, 150.0, 100)
        for (m in 200 downTo 40 step 12) fix(m, 0.0)
        fix(30, 300.0); fix(28, 600.0)
        for (m in 20 downTo 0) fix(m, 900.0)
        c.store.log(Ev.MODE, Mode.OUT.label)
    }

    @Test fun standingInAShop() {
        trip()
        val t = show("out")
        assertTrue("$t", "Out" in t && "Stop" in t)
        // Just after midnight the earlier part belongs to yesterday.
        if (java.time.LocalTime.now(TOKYO).hour >= 4) assertTrue("$t", "On the way" in t && "Home" in t)
        assertTrue("$t", t.any { it.startsWith("Stopped here for") && it.endsWith("Checking every minute.") })
    }
    @Test fun atHome() {
        c.store.addPlace("Home", 10.0, 150.0, 100)
        for (m in 200 downTo 0 step 10) fix(m, 0.0)
        c.store.log(Ev.MODE, Mode.STILL.label)
        assertTrue("Home" in show("home"))
    }
    @Test fun locationOffSaysNotRecording() {
        trip(); shadowOf(c.getSystemService(android.location.LocationManager::class.java)).setLocationEnabled(false)
        val t = show("wrong")
        assertTrue("$t", "Not recording" in t && "Open location settings" in t)
    }
    @Test fun withoutPlacesItAsksForOne() { fix(3, 0.0); assertTrue("Save this place" in show("no-places")) }
    @Test fun otherTabs() {
        trip(); c.store.addGap(Gap(GapKind.NOT_RECORDED, now - 9 * HOUR, now - 7 * HOUR, "phone location was switched off"))
        assertTrue("Home" in show("places", "Places"))
        assertTrue("Timings" in show("settings", "Settings"))
        assertTrue("Export the full log as a text file" in show("log", "Log"))
    }
}
