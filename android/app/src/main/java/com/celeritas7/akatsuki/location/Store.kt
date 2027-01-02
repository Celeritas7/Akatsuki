package com.celeritas7.akatsuki.location

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.celeritas7.akatsuki.location.core.*

/** Everything the app remembers, in one small file on the phone. The token is kept elsewhere (see [TokenStore]). */
class Store(context: Context, name: String? = "akatsuki-location.db") : SQLiteOpenHelper(context, name, null, 1), FixStore {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("create table fixes (id integer primary key autoincrement, t integer not null, lat real not null, lon real not null, acc integer not null, state text not null default 'WAITING', done_at integer)")
        db.execSQL("create index fixes_state on fixes (state, t, id)")
        db.execSQL("create index fixes_t on fixes (t)")
        db.execSQL("create table events (id integer primary key autoincrement, at integer not null, type text not null, detail text not null, since integer)")
        db.execSQL("create index events_at on events (at)")
        db.execSQL("create table gaps (id integer primary key autoincrement, kind text not null, since integer not null, until integer not null, reason text not null)")
        db.execSQL("create table places (id integer primary key autoincrement, name text not null, lat real not null, lon real not null, radius integer not null)")
        db.execSQL("create table kv (k text primary key, v integer not null)")
    }

    /** Never drop a table here: updates must keep the queue and the log. */
    override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) = Unit

    private fun values(vararg p: Pair<String, Any?>) = ContentValues().apply {
        for ((k, v) in p) when (v) {
            null -> putNull(k)
            is Long -> put(k, v)
            is Int -> put(k, v)
            is Double -> put(k, v)
            else -> put(k, v.toString())
        }
    }

    private fun <T> list(sql: String, vararg args: Any, row: (Cursor) -> T): List<T> =
        readableDatabase.rawQuery(sql, args.map { it.toString() }.toTypedArray()).use { c ->
            buildList { while (c.moveToNext()) add(row(c)) }
        }

    private fun one(sql: String, vararg args: Any): Long = list(sql, *args) { if (it.isNull(0)) 0L else it.getLong(0) }.firstOrNull() ?: 0L

    // Small numbers that must survive a restart.
    fun get(k: String): Long = one("select v from kv where k = ?", k)
    fun set(k: String, v: Long) {
        writableDatabase.insertWithOnConflict("kv", null, values("k" to k, "v" to v), SQLiteDatabase.CONFLICT_REPLACE)
    }

    // Fixes
    fun addFix(t: Long, lat: Double, lon: Double, acc: Int): Long =
        writableDatabase.insertOrThrow("fixes", null, values("t" to t, "lat" to lat, "lon" to lon, "acc" to acc))

    override fun oldestWaiting(): Fix? = list("select id, t, lat, lon, acc from fixes where state = 'WAITING' order by t, id limit 1") {
        Fix(it.getLong(0), it.getLong(1), it.getDouble(2), it.getDouble(3), it.getInt(4))
    }.firstOrNull()

    override fun markTooOld(limit: Long): Int = writableDatabase.update(
        "fixes", values("state" to FixState.TOO_OLD, "done_at" to System.currentTimeMillis()), "state = 'WAITING' and t < ?", arrayOf(limit.toString()))

    override fun mark(id: Long, state: FixState, now: Long) {
        writableDatabase.update("fixes", values("state" to state, "done_at" to now), "id = ?", arrayOf(id.toString()))
    }

    fun count(state: FixState): Int = one("select count(*) from fixes where state = ?", state).toInt()
    fun oldestWaitingTime(): Long = one("select min(t) from fixes where state = 'WAITING'")
    fun fixes(from: Long): List<Fix> = list("select id, t, lat, lon, acc from fixes where t >= ? order by t", from) {
        Fix(it.getLong(0), it.getLong(1), it.getDouble(2), it.getDouble(3), it.getInt(4))
    }

    // Log
    fun log(type: Ev, detail: String = "", at: Long = System.currentTimeMillis(), from: Long? = null) {
        writableDatabase.insertOrThrow("events", null, values("at" to at, "type" to type, "detail" to detail, "since" to from))
    }

    fun events(from: Long, to: Long = Long.MAX_VALUE): List<Event> =
        list("select at, type, detail, since from events where at >= ? and at <= ? order by at, id", from, to) {
            Event(it.getLong(0), Ev.valueOf(it.getString(1)), it.getString(2), if (it.isNull(3)) null else it.getLong(3))
        }

    fun lastEvent(vararg types: Ev): Event? =
        list("select at, type, detail, since from events where type in (${types.joinToString { "'$it'" }}) order by at desc, id desc limit 1") {
            Event(it.getLong(0), Ev.valueOf(it.getString(1)), it.getString(2), if (it.isNull(3)) null else it.getLong(3))
        }.firstOrNull()

    fun addGap(g: Gap) {
        writableDatabase.insertOrThrow("gaps", null, values("kind" to g.kind, "since" to g.from, "until" to g.to, "reason" to g.reason))
        log(Ev.GAP, g.line())
    }

    fun gaps(from: Long): List<Gap> = list("select kind, since, until, reason from gaps where until >= ? order by until desc", from) {
        Gap(GapKind.valueOf(it.getString(0)), it.getLong(1), it.getLong(2), it.getString(3))
    }

    // Saved places
    fun places(): List<SavedPlace> = list("select id, name, lat, lon, radius from places order by id") {
        SavedPlace(it.getLong(0), it.getString(1), it.getDouble(2), it.getDouble(3), it.getInt(4))
    }
    fun addPlace(name: String, lat: Double, lon: Double, radius: Int) =
        writableDatabase.insertOrThrow("places", null, values("name" to name, "lat" to lat, "lon" to lon, "radius" to radius))
    fun removePlace(id: Long) { writableDatabase.delete("places", "id = ?", arrayOf(id.toString())) }

    /** Waiting fixes are never deleted. Finished ones go after 7 days, the log after 60. */
    fun cleanUp(now: Long) {
        writableDatabase.delete("fixes", "state <> 'WAITING' and done_at < ?", arrayOf((now - 7 * DAY).toString()))
        writableDatabase.delete("events", "at < ?", arrayOf((now - 60 * DAY).toString()))
    }

    /** The text that leaves the phone when you export the log. It must never contain a position or a place name. */
    fun export(): String = buildString {
        appendLine("Akatsuki Location log, Tokyo time. Contains no coordinates.")
        appendLine("Version ${BuildConfig.VERSION_NAME}, ${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}, Android ${android.os.Build.VERSION.RELEASE}")
        appendLine("Waiting ${count(FixState.WAITING)}, sent (7 days) ${count(FixState.SENT)}, too old ${count(FixState.TOO_OLD)}, refused ${count(FixState.REFUSED)}")
        appendLine()
        for (e in events(0)) {
            append(stamp(e.at)).append("  ").append(e.type.text)
            if (e.from != null) append(" (since ").append(stamp(e.from)).append(")")
            if (e.detail.isNotEmpty()) append(": ").append(e.detail)
            appendLine()
        }
    }
}
