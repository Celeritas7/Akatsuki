package com.celeritas7.akatsuki.location.core

enum class SegKind { PLACE, STOP, MOVE, GAP }

/** One stretch of the day. [text] is the place's name, or the reason of a gap. */
data class Seg(val kind: SegKind, val from: Long, val to: Long, val text: String = "")

/** Turns the fixes on this phone into a readable day. Akatsuki does its own reckoning; the rules here are close to it. */
object Today {
    const val STOP_MS = 4 * MINUTE
    private const val STOP_M = 70

    private class Run(var kind: SegKind, val place: SavedPlace?, val first: Long, var last: Long, var fixes: Int = 1)

    /** [fixes] in time order. They may start before [from], so that the day begins with the right place. */
    fun build(fixes: List<Fix>, places: List<SavedPlace>, from: Long, now: Long, reason: (Long, Long) -> String): List<Seg> {
        val out = mutableListOf<Seg>()
        var block = mutableListOf<Fix>()
        fun flush(end: Long) { if (block.isNotEmpty()) out += segments(runs(block, places), end); block = mutableListOf() }
        for (f in fixes) {
            val last = block.lastOrNull()?.t
            if (last != null && f.t - last > GAP_MS) {
                flush(last)
                if (f.t > from) out += Seg(SegKind.GAP, last, f.t, reason(last, f.t))
            }
            block += f
        }
        val last = block.lastOrNull()?.t ?: return emptyList()
        if (now - last > GAP_MS) { flush(last); out += Seg(SegKind.GAP, last, now, reason(last, now)) } else flush(now)
        return out.filter { it.to > from && it.to > it.from }.map { it.copy(from = maxOf(it.from, from)) }
    }

    private fun runs(fixes: List<Fix>, places: List<SavedPlace>): List<Run> {
        val runs = mutableListOf<Run>()
        var anchor: Point? = null
        for (f in fixes) {
            val p = Point(f.lat, f.lon, f.accM.toFloat())
            val cur = runs.lastOrNull()
            val here = places.firstOrNull { it.check(p) == Where.INSIDE }
                ?: cur?.place?.takeIf { it.check(p) == Where.UNCLEAR }
            if (here != null) {
                anchor = null
                if (cur?.place?.id == here.id) { cur.last = f.t; cur.fixes++ }
                else runs += Run(SegKind.PLACE, here, f.t, f.t)
                continue
            }
            // Too vague to say where this is, but the phone was recording.
            if (f.accM > 150 && cur != null) { cur.last = f.t; continue }
            val a = anchor
            if (a != null && cur != null && distanceM(a.lat, a.lon, p.lat, p.lon) - p.accM <= STOP_M) {
                cur.last = f.t; cur.fixes++
            } else { anchor = p; runs += Run(SegKind.MOVE, null, f.t, f.t) }
        }
        for (r in runs) if (r.place == null && r.last - r.first >= STOP_MS) r.kind = SegKind.STOP
        // One stray fix between two stretches at the same place is not a trip.
        var i = 1
        while (i < runs.size - 1) {
            val a = runs[i - 1]; val b = runs[i + 1]
            if (runs[i].place == null && runs[i].fixes == 1 && a.place != null && a.place.id == b.place?.id) {
                a.last = b.last; runs.removeAt(i + 1); runs.removeAt(i)
            } else i++
        }
        return runs
    }

    /** Joins the runs without holes. Time between two stretches belongs to the way between them. */
    private fun segments(runs: List<Run>, end: Long): List<Seg> {
        val out = mutableListOf<Seg>()
        runs.forEachIndexed { i, r ->
            val next = runs.getOrNull(i + 1)
            val before = out.lastOrNull()
            val to = when {
                next == null -> end
                r.kind != SegKind.MOVE && next.kind == SegKind.MOVE -> r.last
                else -> next.first
            }
            if (r.kind == SegKind.MOVE && before?.kind == SegKind.MOVE) out[out.size - 1] = before.copy(to = to)
            else out += Seg(r.kind, before?.to ?: r.first, to, r.place?.name.orEmpty())
        }
        return out
    }
}
