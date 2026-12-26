package com.celeritas7.akatsuki.location.core

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

data class Point(val lat: Double, val lon: Double, val accM: Float)

data class SavedPlace(val id: Long, val name: String, val lat: Double, val lon: Double, val radiusM: Int)

fun distanceM(aLat: Double, aLon: Double, bLat: Double, bLon: Double): Double {
    val p = Math.PI / 180
    val h = sin((bLat - aLat) * p / 2).pow(2) +
        cos(aLat * p) * cos(bLat * p) * sin((bLon - aLon) * p / 2).pow(2)
    return 2 * 6_371_000 * asin(sqrt(h))
}

enum class Where { INSIDE, OUTSIDE, UNCLEAR }

fun SavedPlace.check(p: Point): Where {
    val d = distanceM(lat, lon, p.lat, p.lon)
    return when {
        d - p.accM > radiusM -> Where.OUTSIDE
        d <= radiusM && p.accM <= 150 -> Where.INSIDE
        else -> Where.UNCLEAR
    }
}

/**
 * Decides whether the phone is on the move. Fed by the motion sensor and by each fix.
 * At a saved place the sensor alone does not start commute timing (walking around the house would):
 * it asks for a few close-together checks, and only a fix outside the place counts as leaving.
 */
class Movement(private val places: () -> List<SavedPlace>) {
    var moving = false; private set
    var placeId: Long? = null; private set
    private var ref: Point? = null
    private var lastMoved = 0L
    private var checkUntil = 0L

    /** Use commute timing now? */
    fun active(now: Long) = moving || now < checkUntil

    fun onMotionSensor(now: Long) {
        lastMoved = now
        if (placeId != null) checkUntil = now + CHECK_MS else moving = true
    }

    fun onFix(now: Long, p: Point, speed: Float?, stillAfterMin: Int) {
        val known = places()
        val here = known.firstOrNull { it.check(p) == Where.INSIDE }
        val before = known.firstOrNull { it.id == placeId }
        if (here != null) {
            placeId = here.id; moving = false; ref = p
            return
        }
        // An unclear fix (poor accuracy indoors) must not look like leaving.
        if (before != null && before.check(p) == Where.UNCLEAR) return
        val left = before != null
        placeId = null
        val r = ref
        val jumped = r != null && distanceM(r.lat, r.lon, p.lat, p.lon) - p.accM - r.accM > MOVED_M
        if (r == null || jumped || left) ref = p
        if (left || jumped || (speed != null && speed > WALKING_MS && p.accM <= 50)) {
            moving = true; lastMoved = now
        } else if (moving && now - lastMoved >= stillAfterMin * MINUTE) {
            moving = false
        }
    }

    companion object {
        const val MOVED_M = 40
        const val WALKING_MS = 0.8f
        const val CHECK_MS = 4 * MINUTE
    }
}
