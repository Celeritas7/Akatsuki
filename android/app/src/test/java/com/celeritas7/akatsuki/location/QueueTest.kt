package com.celeritas7.akatsuki.location

import com.celeritas7.akatsuki.location.core.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Uses the real on-phone storage, with a made-up server. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class QueueTest {
    private val store = Store(RuntimeEnvironment.getApplication(), null)
    private var now = at("2026-06-03T12:00")
    private var answer: (Fix) -> Reply = { Reply.Http(200) }
    private val got = mutableListOf<Long>()
    private var tooOld = 0
    private val sender = Sender(store, { f -> answer(f).also { if (it == Reply.Http(200)) got += f.t } }, { now }, onTooOld = { tooOld += it })
    private fun add(t: Long) = store.addFix(t, 10.123456, 150.654321, 12)

    @After fun close() = store.close()

    @Test fun offlineThenOnlineKeepsTheOrder() {
        answer = { Reply.NoNetwork }
        val times = (1..5).map { now - 60 * MINUTE + it * MINUTE }
        // Stored out of order on purpose.
        for (t in times.shuffled(java.util.Random(1))) add(t)
        assertTrue(sender.run() is SendResult.Retry)
        assertEquals(5, store.count(FixState.WAITING))
        answer = { Reply.Http(200) }
        assertEquals(SendResult.Empty, sender.run())
        assertEquals(times, got)
        assertEquals(5, store.count(FixState.SENT))
    }
    @Test fun aRetryLosesNothingAndDoesNotSkipAhead() {
        val times = (1..4).map { now - HOUR + it * MINUTE }
        times.forEach(::add)
        var n = 0
        answer = { if (++n % 2 == 0) Reply.Http(500) else Reply.Http(200) }
        var rounds = 0
        while (sender.run() != SendResult.Empty) { assertTrue(++rounds < 20) }
        assertEquals(times, got)
    }
    @Test fun waitsGrowAndStopAt15Minutes() {
        add(now); answer = { Reply.Http(503) }
        val waits = (1..7).map { (sender.run() as SendResult.Retry).afterMs / 1000 }
        assertEquals(listOf(30L, 60, 120, 240, 480, 900, 900), waits)
    }
    @Test fun fixesOlderThanADayAreMarkedNotSent() {
        add(now - DAY - MINUTE); add(now - DAY + 30_000); add(now - HOUR)
        assertEquals(SendResult.Empty, sender.run())
        assertEquals(listOf(now - HOUR), got)
        assertEquals(2, store.count(FixState.TOO_OLD))
        assertEquals(1, store.count(FixState.SENT))
        assertEquals(2, tooOld)
    }
    @Test fun aFixThatBecomesTooOldWhileSendingIsNotCountedAsSent() {
        add(now - DAY + 2 * MINUTE)
        answer = { now += 5 * MINUTE; Reply.Http(200) }
        sender.run()
        assertEquals(0, store.count(FixState.SENT)); assertEquals(1, store.count(FixState.TOO_OLD))
    }
    @Test fun a401StopsAndKeepsEverything() {
        add(now - HOUR); add(now)
        var calls = 0
        answer = { calls++; Reply.Http(401) }
        assertEquals(SendResult.WrongToken, sender.run())
        assertEquals(1, calls); assertEquals(2, store.count(FixState.WAITING))
    }
    @Test fun oneUnreadableFixCannotBlockTheRest() {
        val bad = now - HOUR
        add(bad); add(now)
        answer = { if (it.t == bad) Reply.Http(400) else Reply.Http(200) }
        repeat(4) { assertTrue(sender.run() is SendResult.Retry) }
        assertEquals(SendResult.Empty, sender.run())
        assertEquals(1, store.count(FixState.REFUSED)); assertEquals(listOf(now), got)
    }
    @Test fun cleanUpKeepsWaitingFixesAndDeletesFinishedOnesAfter7Days() {
        val old = add(now - 9 * DAY); add(now - 9 * DAY + 1); val fresh = add(now - 6 * DAY)
        store.mark(old, FixState.SENT, now - 8 * DAY); store.mark(fresh, FixState.SENT, now - 6 * DAY)
        store.cleanUp(now)
        assertEquals(1, store.count(FixState.WAITING)); assertEquals(1, store.count(FixState.SENT))
    }
    @Test fun theExportHasNoCoordinatesOrPlaceNames() {
        add(now); store.addPlace("Secret name", 10.123456, 150.654321, 100)
        store.addGap(Gap(GapKind.NOT_RECORDED, now - HOUR, now, UNKNOWN))
        Ev.entries.forEach { store.log(it, "", now) }
        val text = store.export()
        assertTrue(text.contains("reason unknown"))
        for (bad in listOf("10.12", "150.65", "Secret")) assertFalse(bad, text.contains(bad))
    }
}
