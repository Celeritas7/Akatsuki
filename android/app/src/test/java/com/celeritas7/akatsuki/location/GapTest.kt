package com.celeritas7.akatsuki.location

import com.celeritas7.akatsuki.location.core.*
import org.junit.Assert.*
import org.junit.Test

class GapTest {
    private val from = at("2026-06-03T12:00")
    private val to = at("2026-06-03T14:00")
    private fun m(min: Int) = from + min * MINUTE
    private fun why(vararg e: Event, s: Settings = Settings()) = GapReason.notRecorded(from, to, e.sortedBy { it.at }, s)

    @Test fun reboot() = assertEquals("the phone was switched off or restarting",
        why(Event(m(5), Ev.SHUTDOWN), Event(m(115), Ev.BOOT), Event(m(116), Ev.SERVICE_START)))
    @Test fun rebootWithoutAShutdownMessage() = assertEquals("the phone restarted (the switch-off time is not known)",
        why(Event(m(-3000), Ev.SHUTDOWN), Event(m(-2990), Ev.BOOT), Event(m(110), Ev.BOOT), Event(m(111), Ev.SERVICE_START)))
    @Test fun restartedButTheAppWasNotStarted() = assertEquals("the phone restarted and the app did not start again until 2026-06-03 13:58",
        why(Event(m(3), Ev.SHUTDOWN), Event(m(5), Ev.BOOT), Event(m(118), Ev.SERVICE_START)))
    @Test fun locationOff() = assertEquals("phone location was switched off", why(Event(m(4), Ev.LOCATION_OFF), Event(m(119), Ev.LOCATION_ON)))
    @Test fun locationOffSinceBeforeTheGap() = assertEquals("phone location was switched off", why(Event(m(-10), Ev.LOCATION_OFF)))
    @Test fun permissionLost() = assertEquals("the location permission was missing", why(Event(m(10), Ev.PERMISSION_LOST)))
    @Test fun appStoppedByAndroid() = assertEquals("Android stopped the app: x", why(Event(m(119), Ev.APP_DEAD, "Android stopped the app: x", m(6))))
    @Test fun appDeadWithoutAReasonStaysUnknown() = assertTrue(why(Event(m(119), Ev.APP_DEAD, "", m(6))).startsWith(UNKNOWN))
    @Test fun noPositionFound() = assertEquals("the phone could not find its position",
        why(*(1..9).map { Event(m(it * 12), Ev.NO_FIX) }.toTypedArray()))
    @Test fun pausedInDoze() = assertEquals("Android paused the app while the phone was in deep sleep (Doze)",
        why(Event(m(8), Ev.DOZE_ON), Event(m(118), Ev.LATE, "", m(12))))
    @Test fun nothingLogged() = assertEquals(UNKNOWN, why())
    @Test fun aShortCauseDoesNotExplainALongGap() {
        assertEquals(UNKNOWN, why(Event(m(50), Ev.LOCATION_OFF), Event(m(55), Ev.LOCATION_ON)))
        assertEquals("partly because phone location was switched off; the rest is unknown",
            why(Event(m(50), Ev.LOCATION_OFF), Event(m(80), Ev.LOCATION_ON)))
    }
    @Test fun batterySaverAloneIsNotGivenAsTheReason() = assertEquals(UNKNOWN, why(Event(m(2), Ev.SAVER_ON)))
    @Test fun plannedNight() = assertEquals("nights are switched off in your settings", GapReason.notRecorded(
        at("2026-06-02T23:55"), at("2026-06-03T06:00"), emptyList(), Settings(nightOn = false)))
    @Test fun notSentBecauseOfNoNetwork() = assertEquals("no network", GapReason.notSent(from, to, listOf(Event(m(12), Ev.NO_NETWORK), Event(to, Ev.NETWORK_OK))))
    @Test fun notSentForOtherReasons() {
        assertEquals("the server answered with errors", GapReason.notSent(from, to, listOf(Event(m(12), Ev.SERVER_ERROR))))
        assertEquals("the server refused the token", GapReason.notSent(from, to, listOf(Event(m(12), Ev.WRONG_TOKEN), Event(m(13), Ev.NO_NETWORK))))
        assertEquals(UNKNOWN, GapReason.notSent(from, to, emptyList()))
    }
    @Test fun oneLineInTokyoTime() = assertEquals("No fixes from 2026-06-03 12:00 to 2026-06-03 14:00 (2 h 0 min): reason unknown",
        Gap(GapKind.NOT_RECORDED, from, to, UNKNOWN).line())
}
