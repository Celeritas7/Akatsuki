package com.celeritas7.akatsuki.location

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Base64
import com.celeritas7.akatsuki.location.core.*
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** The only place in the app that talks to the network, and it knows only the Akatsuki address. */
class Http(private val context: Context) {
    private val url get() = URL(DebugHooks.endpoint(context) ?: BuildConfig.ENDPOINT)

    /** Difference between the phone's clock and the server's, from the last answer. */
    @Volatile var clockOffMs = 0L; private set

    fun send(f: Fix, token: String) = post(token, """{"_type":"location","lat":${f.lat},"lon":${f.lon},"tst":${f.t / 1000},"acc":${f.accM}}""")

    /**
     * Checks a token without adding a position: the server checks the token first and then ignores a fix
     * that is two days old.
     */
    fun checkToken(token: String) = post(token, """{"_type":"location","lat":0,"lon":0,"tst":${(System.currentTimeMillis() - 2 * DAY) / 1000},"acc":1}""")

    private fun post(token: String, body: String): Reply {
        val c = url.openConnection() as HttpURLConnection
        return try {
            c.requestMethod = "POST"
            c.connectTimeout = 15_000
            c.readTimeout = 20_000
            c.instanceFollowRedirects = false
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.setRequestProperty("User-Agent", "akatsuki-location")
            c.setRequestProperty("Authorization", "Basic " + Base64.encodeToString("phone:$token".toByteArray(), Base64.NO_WRAP))
            c.outputStream.use { it.write(body.toByteArray()) }
            val code = c.responseCode
            if (c.date > 0) clockOffMs = System.currentTimeMillis() - c.date
            Reply.Http(code)
        } catch (_: IOException) {
            // Code 0: there is a working network, but the server did not answer.
            if (online(context)) Reply.Http(0) else Reply.NoNetwork
        } finally {
            c.disconnect()
        }
    }

    companion object {
        fun online(context: Context): Boolean {
            val cm = context.getSystemService(ConnectivityManager::class.java)
            return cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        }
    }
}
