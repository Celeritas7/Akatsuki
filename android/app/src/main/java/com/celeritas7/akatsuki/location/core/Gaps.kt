package com.celeritas7.akatsuki.location.core

import java.time.Instant
import java.time.format.DateTimeFormatter

enum class Ev(val text: String) {
    SERVICE_START("Service started"),
    SERVICE_STOP("Service stopped"),
    TRACKING_ON("Recording switched on"),
    TRACKING_OFF("Recording switched off by you"),
    SHUTDOWN("Phone switched off"),
    BOOT("Phone started"),
    APP_UPDATED("App updated"),
    MODE("Timing changed"),
    MOTION("Movement noticed"),
    WIFI_LOST("Wi-Fi lost: checking if you left"),
    SENSOR("Motion sensor"),
    LOCATION_OFF("Phone location switched off"),
    LOCATION_ON("Phone location switched on"),
    PERMISSION_LOST("Location permission lost"),
    PERMISSION_OK("Location permission given"),
    BATTERY_EXEMPT_LOST("Battery setting changed back to optimised"),
    BATTERY_EXEMPT_OK("Battery optimisation is off for this app"),
    NO_FIX("No position found"),
    POOR_FIX("Poor accuracy"),
    NO_NETWORK("No network"),
    NETWORK_OK("Network is back"),
    SERVER_ERROR("Server error"),
    WRONG_TOKEN("Wrong token"),
    TOKEN_SAVED("Token saved"),
    TOO_OLD("Too old, not accepted"),
    REFUSED("Refused by the server"),
    SAVER_ON("Battery saver on"),
    SAVER_OFF("Battery saver off"),
    DOZE_ON("Deep sleep (Doze) started"),
    DOZE_OFF("Deep sleep (Doze) ended"),
    LOW_BATTERY("Low battery: using still timing"),
    BATTERY_OK("Battery is above your limit again"),
    LATE("Android woke the app late"),
    APP_DEAD("App was not running"),
    CLOCK("Phone clock"),
    ERROR("App error"),
    GAP("Gap"),
    ALERT("Alert shown"),
}

/** [from] is set when the event describes a stretch of time that ended at [at]. Never holds coordinates. */
data class Event(val at: Long, val type: Ev, val detail: String = "", val from: Long? = null)

enum class GapKind { NOT_RECORDED, NOT_SENT }

data class Gap(val kind: GapKind, val from: Long, val to: Long, val reason: String) {
    fun line(): String {
        val min = (to - from) / MINUTE
        val what = if (kind == GapKind.NOT_RECORDED) "No fixes" else "Fixes saved but not sent"
        return "$what from ${stamp(from)} to ${stamp(to)} (${min / 60} h ${min % 60} min): $reason"
    }
}

private val STAMP = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
fun stamp(t: Long): String = STAMP.format(Instant.ofEpochMilli(t).atZone(TOKYO))

const val GAP_MS = 30 * MINUTE
const val UNKNOWN = "reason unknown"

object GapReason {
    private class Span(val from: Long, val to: Long, val why: String)

    /**
     * Names the cause that covers most of the gap. A cause that covers at least half is given as the reason,
     * one that covers a tenth is given as part of it, and anything less is "reason unknown".
     * [events] must be in time order and should start well before [from].
     */
    fun notRecorded(from: Long, to: Long, events: List<Event>, settings: Settings): String {
        val seen = events.filter { it.at <= to + MINUTE }
        val spans = buildList {
            addAll(state(seen, to, Ev.PERMISSION_LOST, Ev.PERMISSION_OK, "the location permission was missing"))
            addAll(state(seen, to, Ev.LOCATION_OFF, Ev.LOCATION_ON, "phone location was switched off"))
            addAll(state(seen, to, Ev.TRACKING_OFF, Ev.TRACKING_ON, "you had switched recording off"))
            addAll(phoneOff(seen, from))
            seen.filter { it.type == Ev.APP_DEAD && it.from != null }.forEach {
                add(Span(it.from!!, it.at, it.detail.ifEmpty { "$UNKNOWN (the app was not running and Android gave no reason)" }))
            }
            addAll(noFix(seen, from))
            seen.filter { it.type == Ev.LATE && it.from != null }.forEach { add(Span(it.from!!, it.at, late(seen, it))) }
        }
        val total = (to - from).toDouble()
        // Same reason in several pieces counts together. The list order above settles a tie.
        val share = LinkedHashMap<String, Double>()
        for (s in spans) {
            val part = (minOf(s.to, to) - maxOf(s.from, from)).coerceAtLeast(0) / total
            share[s.why] = (share[s.why] ?: 0.0) + part
        }
        if (Timing.plannedOffMs(from, to, settings) / total >= 0.5) return "nights are switched off in your settings"
        val best = share.maxByOrNull { it.value } ?: return UNKNOWN
        return when {
            best.value >= 0.5 -> best.key
            best.value >= 0.1 && !best.key.startsWith(UNKNOWN) -> "partly because ${best.key}; the rest is unknown"
            else -> UNKNOWN
        }
    }

    fun notSent(from: Long, to: Long, events: List<Event>): String {
        val hits = events.filter { it.at in from..to }.groupingBy { it.type }.eachCount()
        val best = listOf(Ev.WRONG_TOKEN, Ev.NO_NETWORK, Ev.SERVER_ERROR).filter { it in hits }
        return when {
            Ev.WRONG_TOKEN in best -> "the server refused the token"
            Ev.NO_NETWORK in best && (hits[Ev.NO_NETWORK]!! >= (hits[Ev.SERVER_ERROR] ?: 0)) -> "no network"
            Ev.SERVER_ERROR in best -> "the server answered with errors"
            else -> UNKNOWN
        }
    }

    private fun state(ev: List<Event>, end: Long, on: Ev, off: Ev, why: String): List<Span> {
        val out = mutableListOf<Span>()
        var since: Long? = null
        for (e in ev) {
            if (e.type == on && since == null) since = e.at
            if (e.type == off && since != null) { out += Span(since, e.at, why); since = null }
        }
        since?.let { out += Span(it, end, why) }
        return out
    }

    private fun phoneOff(ev: List<Event>, gapStart: Long): List<Span> = ev.filter { it.type == Ev.BOOT }.flatMap { boot ->
        val earlier = ev.lastOrNull { it.type == Ev.BOOT && it.at < boot.at }?.at ?: 0
        val off = ev.lastOrNull { it.type == Ev.SHUTDOWN && it.at in earlier..boot.at }?.at
        val next = ev.firstOrNull { it.type == Ev.BOOT && it.at > boot.at }?.at ?: Long.MAX_VALUE
        val start = ev.firstOrNull { it.type == Ev.SERVICE_START && it.at >= boot.at && it.at < next }?.at
        buildList {
            add(Span(off ?: gapStart, boot.at, if (off != null) "the phone was switched off or restarting"
                else "the phone restarted (the switch-off time is not known)"))
            if (start != null) add(Span(boot.at, start,
                "the phone restarted and the app did not start again until ${stamp(start)}"))
        }
    }

    /** Failed attempts count as one stretch while they follow each other at the planned pace. */
    private fun noFix(ev: List<Event>, gapStart: Long): List<Span> {
        val slack = (MAX_INTERVAL_MIN + 5) * MINUTE
        var prev = gapStart
        return ev.filter { it.type == Ev.NO_FIX && it.at > gapStart }.map { e ->
            val start = if (e.at - prev <= slack) prev else e.at - MINUTE
            prev = e.at + MINUTE
            Span(start, prev, "the phone could not find its position")
        }
    }

    private fun late(ev: List<Event>, e: Event): String {
        val dozing = ev.lastOrNull { (it.type == Ev.DOZE_ON || it.type == Ev.DOZE_OFF) && it.at <= e.at - MINUTE }?.type == Ev.DOZE_ON
        val saver = ev.lastOrNull { (it.type == Ev.SAVER_ON || it.type == Ev.SAVER_OFF) && it.at <= e.at }?.type == Ev.SAVER_ON
        return "Android paused the app" + when {
            dozing -> " while the phone was in deep sleep (Doze)"
            saver -> " while battery saver was on"
            else -> ""
        }
    }
}

/** Decides when to warn. Times that you switched off yourself do not count. */
object AlertPolicy {
    const val NO_FIX_MS = 60 * MINUTE
    const val NO_SEND_MS = 3 * HOUR

    fun noFix(now: Long, lastFix: Long, s: Settings) =
        now - lastFix - Timing.plannedOffMs(lastFix, now, s) >= NO_FIX_MS

    fun noSend(now: Long, lastSent: Long, s: Settings) =
        now - lastSent - Timing.plannedOffMs(lastSent, now, s) >= NO_SEND_MS
}
