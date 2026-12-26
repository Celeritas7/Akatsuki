package com.celeritas7.akatsuki.location.core

data class Fix(val id: Long, val t: Long, val lat: Double, val lon: Double, val accM: Int)

enum class FixState { WAITING, SENT, TOO_OLD, REFUSED }

interface FixStore {
    fun oldestWaiting(): Fix?
    /** Marks every waiting fix taken before [limit] as too old and returns how many there were. */
    fun markTooOld(limit: Long): Int
    fun mark(id: Long, state: FixState, now: Long)
}

sealed interface Reply {
    data class Http(val code: Int) : Reply
    data object NoNetwork : Reply
}

fun interface Transport { fun send(f: Fix): Reply }

sealed interface SendResult {
    data object Empty : SendResult
    data object WrongToken : SendResult
    data class Retry(val afterMs: Long, val why: Reply) : SendResult
}

/**
 * Sends the oldest waiting fix, one at a time, and stops at the first failure so the order never changes.
 * A fix leaves the queue only after a 200, or when it is too old for Akatsuki to accept.
 */
class Sender(
    private val store: FixStore,
    private val transport: Transport,
    private val clock: () -> Long,
    private val onSent: (Fix) -> Unit = {},
    private val onTooOld: (Int) -> Unit = {},
    private val onRefused: (Fix, Int) -> Unit = { _, _ -> },
) {
    private var failures = 0
    private var badId = -1L
    private var badCount = 0

    fun resetBackoff() { failures = 0 }

    fun run(): SendResult {
        while (true) {
            val old = store.markTooOld(clock() - ACCEPTED_MS)
            if (old > 0) onTooOld(old)
            val f = store.oldestWaiting() ?: return SendResult.Empty
            val reply = transport.send(f)
            if (reply !is Reply.Http) return retry(reply)
            when (reply.code) {
                200 -> {
                    failures = 0
                    // The server answers 200 even when it ignores a fix older than one day.
                    if (clock() - f.t > ACCEPTED_MS) {
                        store.mark(f.id, FixState.TOO_OLD, clock()); onTooOld(1)
                    } else {
                        store.mark(f.id, FixState.SENT, clock()); onSent(f)
                    }
                }
                401 -> return SendResult.WrongToken
                400, 422 -> {
                    // This one fix cannot be read. After five tries, step over it so it cannot block the rest.
                    if (badId != f.id) { badId = f.id; badCount = 0 }
                    if (++badCount < 5) return retry(reply)
                    store.mark(f.id, FixState.REFUSED, clock()); onRefused(f, reply.code)
                }
                else -> return retry(reply)
            }
        }
    }

    private fun retry(why: Reply): SendResult {
        val wait = minOf(30_000L shl minOf(failures, 5), 15 * MINUTE)
        failures++
        return SendResult.Retry(wait, why)
    }

    companion object {
        /** One day, less a minute for the trip to the server. */
        const val ACCEPTED_MS = DAY - MINUTE
    }
}
