package com.celeritas7.akatsuki.location

import com.celeritas7.akatsuki.location.core.*
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDateTime

/** Tokyo time, for example at("2026-06-03T08:30"). 3 June 2026 is a Wednesday, 6 June a Saturday. */
fun at(s: String): Long = LocalDateTime.parse(s).atZone(TOKYO).toInstant().toEpochMilli()

class TimingTest {
    private val s = Settings()
    private fun mode(t: String, moving: Boolean = false, low: Boolean = false, set: Settings = s) = Timing.mode(at(t), set, moving, low)

    @Test fun commuteOnAWeekday() {
        assertEquals(Plan(Mode.COMMUTE, 90_000), Timing.plan(at("2026-06-03T08:30"), s, false, false))
        assertEquals(Mode.COMMUTE, mode("2026-06-03T18:00"))
        assertEquals("the end is not included", Mode.STILL, mode("2026-06-03T19:00"))
    }
    @Test fun publicHolidayCountsAsAWeekday() = assertEquals(Mode.COMMUTE, mode("2026-01-01T08:30")) // a Thursday
    @Test fun noCommuteTimesOnWeekends() {
        assertEquals(Mode.STILL, mode("2026-06-06T08:30"))
        assertEquals(Mode.STILL, mode("2026-06-07T18:30"))
    }
    @Test fun still() = assertEquals(Plan(Mode.STILL, 12 * MINUTE), Timing.plan(at("2026-06-03T13:00"), s, false, false))
    @Test fun night() = assertEquals(Plan(Mode.NIGHT, 18 * MINUTE), Timing.plan(at("2026-06-03T02:00"), s, false, false))
    @Test fun movingBeatsTheClock() {
        assertEquals(Mode.COMMUTE, mode("2026-06-03T13:00", moving = true))
        assertEquals(Mode.COMMUTE, mode("2026-06-03T02:00", moving = true))
        assertEquals(Mode.COMMUTE, mode("2026-06-06T13:00", moving = true))
    }
    @Test fun lowBatteryUsesStillTimingEvenWhenMoving() =
        assertEquals(Plan(Mode.LOW_BATTERY, 12 * MINUTE), Timing.plan(at("2026-06-03T08:30"), s, moving = true, lowBattery = true))
    @Test fun nightsOffWaitsUntilTheNightEnds() =
        assertEquals(Plan(Mode.OFF, 4 * HOUR), Timing.plan(at("2026-06-03T02:00"), s.copy(nightOn = false), true, false))
    @Test fun wakesEarlyWhenAnotherTimingStarts() =
        assertEquals(5 * MINUTE, Timing.plan(at("2026-06-03T07:55"), s, false, false).delayMs)
    @Test fun windowPastMidnight() {
        val n = s.copy(night = Window(23 * 60, 5 * 60))
        assertEquals(Mode.NIGHT, mode("2026-06-03T23:30", set = n))
        assertEquals(Mode.NIGHT, mode("2026-06-03T04:59", set = n))
        assertEquals(Mode.STILL, mode("2026-06-03T05:00", set = n))
    }
    @Test fun neverPlansMoreThan20MinutesWhateverIsEntered() {
        val wild = Settings(commuteSec = 9999, stillMin = 500, nightMin = 500)
        var t = at("2026-06-01T00:00")
        while (t < at("2026-06-08T00:00")) {
            for (moving in listOf(true, false)) for (low in listOf(true, false))
                assertTrue(Timing.plan(t, wild, moving, low).delayMs in 1..20 * MINUTE)
            t += 7 * MINUTE
        }
    }
    @Test fun plannedHoursAreCounted() {
        assertEquals(24.0, s.plannedHours, 0.0)
        assertEquals(18.0, s.copy(nightOn = false).plannedHours, 0.0)
        assertTrue(s.copy(nightOn = false, night = Window(20 * 60, 12 * 60)).plannedHours < MIN_PLANNED_HOURS)
    }
    @Test fun alertsIgnorePlannedNights() {
        val off = s.copy(nightOn = false)
        assertFalse(AlertPolicy.noFix(at("2026-06-03T06:30"), at("2026-06-02T23:50"), off))
        assertTrue(AlertPolicy.noFix(at("2026-06-03T07:00"), at("2026-06-02T23:50"), off))
        assertFalse(AlertPolicy.noFix(at("2026-06-03T12:59"), at("2026-06-03T12:00"), s))
        assertTrue(AlertPolicy.noFix(at("2026-06-03T13:00"), at("2026-06-03T12:00"), s))
        assertFalse(AlertPolicy.noSend(at("2026-06-03T14:59"), at("2026-06-03T12:00"), s))
        assertTrue(AlertPolicy.noSend(at("2026-06-03T15:00"), at("2026-06-03T12:00"), s))
    }
}

/** Positions are made up, in the middle of the ocean. 0.001 degrees of latitude is about 111 m. */
class MovementTest {
    private val place = SavedPlace(1, "A", 10.0, 150.0, 100)
    private var now = at("2026-06-03T13:00")
    private fun p(m: Double, acc: Float = 10f) = Point(10.0 + m / 111_195, 150.0, acc)
    private fun Movement.fix(m: Double, acc: Float = 10f, speed: Float? = null) = onFix(now, p(m, acc), speed, 5)

    @Test fun movingDuringAStillPeriodThenStillAfterFiveMinutes() {
        val m = Movement { emptyList() }
        m.fix(0.0)
        assertFalse(m.active(now))
        m.onMotionSensor(now)
        assertEquals(Mode.COMMUTE, Timing.mode(now, Settings(), m.active(now), false))
        now += MINUTE; m.fix(500.0)
        now += 4 * MINUTE; m.fix(505.0)
        assertTrue("only 4 minutes still", m.active(now))
        now += MINUTE; m.fix(500.0)
        assertFalse(m.active(now))
        assertEquals(Mode.STILL, Timing.mode(now, Settings(), m.active(now), false))
    }
    @Test fun movingIsNoticedFromFixesWithoutASensor() {
        val m = Movement { emptyList() }
        m.fix(0.0); now += 12 * MINUTE; m.fix(300.0)
        assertTrue(m.active(now))
    }
    @Test fun walkingAroundInsideASavedPlaceGoesQuietAgain() {
        val m = Movement { listOf(place) }
        m.fix(0.0)
        m.onMotionSensor(now)
        assertTrue("checks closely first", m.active(now))
        now += 90_000; m.fix(40.0)
        now += 3 * MINUTE; m.fix(20.0)
        assertFalse(m.active(now))
    }
    @Test fun leavingASavedPlace() {
        val m = Movement { listOf(place) }
        m.fix(0.0); m.onMotionSensor(now)
        now += 90_000; m.fix(200.0)
        assertTrue(m.moving); assertNull(m.placeId)
    }
    @Test fun aPoorFixIndoorsIsNotLeaving() {
        val m = Movement { listOf(place) }
        m.fix(0.0); now += 12 * MINUTE; m.fix(400.0, acc = 600f)
        assertFalse(m.active(now)); assertEquals(1L, m.placeId)
    }
}
