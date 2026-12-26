package com.celeritas7.akatsuki.location

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.location.LocationRequest
import android.os.CancellationSignal
import android.os.Handler
import android.os.SystemClock
import com.celeritas7.akatsuki.location.core.MINUTE
import com.celeritas7.akatsuki.location.core.Point

/** Asks Android's own location system for one position. */
class Finder(c: Context, private val handler: Handler) {
    private val lm = c.getSystemService(LocationManager::class.java)
    private var signal: CancellationSignal? = null

    fun cancel() { signal?.cancel() }

    /** [done] gets the best position found, or null. It is called exactly once, within about 75 seconds. */
    fun find(lowPowerFirst: Boolean, goodEnough: (Point) -> Boolean, done: (Location?) -> Unit) {
        val precise = { fallback: Location? ->
            ask(LocationManager.FUSED_PROVIDER, LocationRequest.QUALITY_HIGH_ACCURACY, 25_000) { a ->
                val best = better(a, fallback)
                if (best != null && best.accuracy <= 100) done(best)
                else ask(LocationManager.GPS_PROVIDER, LocationRequest.QUALITY_HIGH_ACCURACY, 30_000) { done(better(it, best)) }
            }
        }
        if (!lowPowerFirst) precise(null)
        else ask(LocationManager.FUSED_PROVIDER, LocationRequest.QUALITY_BALANCED_POWER_ACCURACY, 15_000) { l ->
            if (l != null && goodEnough(Point(l.latitude, l.longitude, l.accuracy))) done(l) else precise(l)
        }
    }

    private fun better(a: Location?, b: Location?) = when {
        a == null -> b
        b == null -> a
        else -> if (a.accuracy <= b.accuracy) a else b
    }

    @SuppressLint("MissingPermission") // checked by the caller; a permission lost in between is caught below
    private fun ask(provider: String, quality: Int, timeoutMs: Long, done: (Location?) -> Unit) {
        if (!lm.hasProvider(provider) || !lm.isProviderEnabled(provider)) { done(null); return }
        val cancel = CancellationSignal().also { signal = it }
        var open = true
        fun close(l: Location?) {
            if (!open) return
            open = false
            // Android may hand back an old position. Only a fresh one is evidence of where the phone is now.
            val fresh = l != null && SystemClock.elapsedRealtimeNanos() - l.elapsedRealtimeNanos < MINUTE * 1_000_000
            done(if (fresh && l.hasAccuracy()) l else null)
        }
        handler.postDelayed({ if (open) { cancel.cancel(); close(null) } }, timeoutMs + 1000)
        try {
            val r = LocationRequest.Builder(0).setQuality(quality).setDurationMillis(timeoutMs).build()
            lm.getCurrentLocation(provider, r, cancel, { handler.post(it) }) { close(it) }
        } catch (_: SecurityException) { close(null) }
    }
}
