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
    @Test fun outIsFasterThanEverythingButLowBatteryAndNightsOff() {
        fun out(t: String, low: Boolean = false, set: Settings = s) = Timing.plan(at(t), set, moving = false, lowBattery = low, out = true)
        assertEquals(Plan(Mode.OUT, MINUTE), out("2026-06-03T13:00"))
        assertEquals(Plan(Mode.OUT, MINUTE), out("2026-06-03T08:30"))
        assertEquals(Mode.OUT, out("2026-06-03T02:00").mode)
        assertEquals(Mode.LOW_BATTERY, out("2026-06-03T13:00", low = true).mode)
        assertEquals(Mode.OFF, out("2026-06-03T02:00", set = s.copy(nightOn = false)).mode)
        assertEquals(30_000L, out("2026-06-03T13:00", set = s.copy(outSec = 1)).delayMs)
    }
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
    @Test fun standingInAShopStaysFast() {
        val m = Movement { listOf(place) }
        m.fix(0.0); now += 12 * MINUTE; m.fix(800.0)
        repeat(50) { now += MINUTE; m.fix(800.0 + it % 3) }
        assertFalse("not moving", m.moving)
        assertTrue("but still out", m.out(now))
    }
    @Test fun anHourAtOneSpotSlowsDownUntilYouMoveOn() {
        val m = Movement { listOf(place) }
        m.fix(0.0); now += 12 * MINUTE; m.fix(5000.0)
        now += HOUR; m.fix(5010.0)
        assertFalse(m.out(now))
        now += 12 * MINUTE; m.fix(5400.0)
        assertTrue(m.out(now))
    }
    @Test fun comingHomeIsQuietAfterAFewCloseChecks() {
        val m = Movement { listOf(place) }
        m.fix(3000.0); assertTrue(m.out(now))
        now += MINUTE; m.fix(20.0)
        assertFalse(m.out(now)); assertTrue(m.active(now))
        now += 4 * MINUTE; m.fix(20.0)
        assertFalse(m.active(now))
    }
    @Test fun withoutSavedPlacesNothingIsOut() {
        val m = Movement { emptyList() }
        m.fix(0.0); now += 12 * MINUTE; m.fix(800.0)
        assertFalse(m.out(now))
    }
    @Test fun aLostWifiAtHomeAsksForCloseChecks() {
        val m = Movement { listOf(place) }
        m.onLeaveHint(now); assertFalse("not at a place", m.active(now))
        m.fix(0.0); now += HOUR
        assertFalse(m.active(now)); m.onLeaveHint(now); assertTrue(m.active(now))
    }
}

/** The list of the day on the first tab. */
class TodayTest {
    private val home = SavedPlace(1, "Home", 10.0, 150.0, 100)
    private val day = at("2026-06-03T00:00")
    private val fixes = mutableListOf<Fix>()
    private fun fix(t: String, m: Double, acc: Int = 10) { fixes += Fix(0, at("2026-06-03T$t"), 10.0 + m / 111_195, 150.0, acc) }
    private fun fixes(from: String, to: String, every: Int, m: Double) {
        var t = at("2026-06-03T$from")
        while (t <= at("2026-06-03T$to")) { fixes += Fix(0, t, 10.0 + m / 111_195, 150.0, 10); t += every * MINUTE }
    }
    private fun build(now: String) = Today.build(fixes, listOf(home), day, at("2026-06-03T$now")) { _, _ -> "why" }
    private fun Seg.say() = "$kind ${stamp(from).takeLast(5)}-${stamp(to).takeLast(5)} $text".trim()

    @Test fun aShoppingTrip() {
        fixes("09:00", "10:00", 12, 0.0)
        fix("10:03", 200.0); fix("10:04", 400.0); fixes("10:06", "10:20", 1, 800.0)
        fix("10:22", 500.0); fix("10:24", 250.0); fixes("10:26", "10:38", 12, 5.0)
        assertEquals(listOf("PLACE 09:00-10:00 Home", "MOVE 10:00-10:06", "STOP 10:06-10:20", "MOVE 10:20-10:26", "PLACE 10:26-10:45 Home"), build("10:45").map { it.say() })
    }
    @Test fun aGapHasItsReason() {
        fix("02:00", 0.0); fix("05:00", 0.0)
        assertEquals(listOf("GAP 02:00-05:00 why", "PLACE 05:00-05:10 Home"), build("05:10").map { it.say() })
        assertEquals("GAP 05:00-06:00 why", build("06:00").last().say())
    }
    @Test fun oneStrayFixAtHomeIsNotATrip() {
        fix("09:00", 0.0); fix("09:12", 300.0); fix("09:24", 0.0)
        assertEquals(listOf("PLACE 09:00-09:30 Home"), build("09:30").map { it.say() })
    }
    @Test fun aVagueFixDoesNotEndAStay() {
        fix("09:00", 0.0); fix("09:12", 400.0, acc = 600); fix("09:24", 0.0)
        assertEquals(1, build("09:30").size)
    }
    @Test fun theDayStartsAtMidnight() {
        fixes += Fix(0, day - 10 * MINUTE, 10.0, 150.0, 10); fix("00:08", 0.0)
        assertEquals(listOf("PLACE 00:00-00:20 Home"), build("00:20").map { it.say() })
        assertTrue(Today.build(emptyList(), listOf(home), day, day + HOUR) { _, _ -> "" }.isEmpty())
    }
}
