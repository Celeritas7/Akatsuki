package com.celeritas7.akatsuki.location.core

import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

val TOKYO: ZoneId = ZoneId.of("Asia/Tokyo")
const val MINUTE = 60_000L
const val HOUR = 60 * MINUTE
const val DAY = 24 * HOUR

/** Akatsuki ends a stay after 30 min of silence, so no plan may leave more than this between two fixes. */
const val MAX_INTERVAL_MIN = 20

/** Minutes after midnight, end not included. May run past midnight (22:00-06:00). Equal ends = never. */
data class Window(val startMin: Int, val endMin: Int) {
    fun contains(min: Int) = when {
        startMin == endMin -> false
        startMin < endMin -> min in startMin until endMin
        else -> min >= startMin || min < endMin
    }
    val lengthMin: Int get() = Math.floorMod(endMin - startMin, 1440)
}

/**
 * The repository is public, so these defaults are deliberately generic.
 * The real times are typed in on the phone and never leave it.
 */
data class Settings(
    val commute1: Window = Window(8 * 60, 9 * 60),
    val commute2: Window = Window(18 * 60, 19 * 60),
    val commuteSec: Int = 90,
    val outSec: Int = 60,
    val stillMin: Int = 12,
    val night: Window = Window(0, 6 * 60),
    val nightMin: Int = 18,
    val nightOn: Boolean = true,
    val lowBatteryPct: Int = 20,
    val stillAfterMin: Int = 5,
) {
    /** Forces every value into the range that is safe for Akatsuki. */
    fun clamped() = copy(
        commuteSec = commuteSec.coerceIn(60, 120),
        outSec = outSec.coerceIn(30, 120),
        stillMin = stillMin.coerceIn(5, 15),
        nightMin = nightMin.coerceIn(5, MAX_INTERVAL_MIN),
        lowBatteryPct = lowBatteryPct.coerceIn(0, 90),
        stillAfterMin = stillAfterMin.coerceIn(2, 15),
    )

    val plannedHours: Double get() = if (nightOn) 24.0 else (1440 - night.lengthMin) / 60.0
}

/** Astrocyte needs this much recorded time for a full day's reading. */
const val MIN_PLANNED_HOURS = 9.0

enum class Mode(val label: String) {
    OUT("out"), COMMUTE("commute"), STILL("still"), NIGHT("night"), LOW_BATTERY("low battery"), OFF("night, not recording")
}

/** [delayMs] is the wait until the next fix; for [Mode.OFF] it is the wait until recording resumes. */
data class Plan(val mode: Mode, val delayMs: Long)

object Timing {
    private fun ZonedDateTime.minuteOfDay() = hour * 60 + minute
    private fun weekday(z: ZonedDateTime) = z.dayOfWeek != DayOfWeek.SATURDAY && z.dayOfWeek != DayOfWeek.SUNDAY

    /** Public holidays count as weekdays: only Saturday and Sunday have no commute times. */
    fun mode(now: Long, s: Settings, moving: Boolean, lowBattery: Boolean, out: Boolean = false): Mode {
        val z = Instant.ofEpochMilli(now).atZone(TOKYO)
        val min = z.minuteOfDay()
        val night = s.night.contains(min)
        return when {
            night && !s.nightOn -> Mode.OFF
            lowBattery -> Mode.LOW_BATTERY
            out -> Mode.OUT
            moving -> Mode.COMMUTE
            weekday(z) && (s.commute1.contains(min) || s.commute2.contains(min)) -> Mode.COMMUTE
            night -> Mode.NIGHT
            else -> Mode.STILL
        }
    }

    fun interval(m: Mode, s: Settings) = when (m) {
        Mode.OUT -> s.outSec * 1000L
        Mode.COMMUTE -> s.commuteSec * 1000L
        Mode.STILL, Mode.LOW_BATTERY -> s.stillMin * MINUTE
        Mode.NIGHT -> s.nightMin * MINUTE
        Mode.OFF -> DAY
    }

    /** The next fix is taken early if a different timing starts before the interval is over. */
    fun plan(now: Long, raw: Settings, moving: Boolean, lowBattery: Boolean, out: Boolean = false): Plan {
        val s = raw.clamped()
        val mode = mode(now, s, moving, lowBattery, out)
        val full = interval(mode, s)
        val limit = now + full
        var t = (now / MINUTE + 1) * MINUTE
        while (t < limit) {
            if (mode(t, s, moving, lowBattery, out) != mode) return Plan(mode, t - now)
            t += MINUTE
        }
        return Plan(mode, full)
    }

    /** Milliseconds between [from] and [to] in which recording was switched off on purpose. */
    fun plannedOffMs(from: Long, to: Long, s: Settings): Long {
        if (s.nightOn || to <= from) return 0
        var sum = 0L
        var t = from
        while (t < to) {
            val next = minOf((t / MINUTE + 1) * MINUTE, to)
            if (mode(t, s, moving = false, lowBattery = false) == Mode.OFF) sum += next - t
            t = next
        }
        return sum
    }
}
