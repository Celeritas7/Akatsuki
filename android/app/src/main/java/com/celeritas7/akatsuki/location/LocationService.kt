package com.celeritas7.akatsuki.location

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import com.celeritas7.akatsuki.location.core.DAY
import com.celeritas7.akatsuki.location.core.Ev
import java.util.concurrent.Executors

class LocationService : Service() {
    private lateinit var thread: HandlerThread
    private lateinit var handler: Handler
    private lateinit var engine: Engine
    private val net = Executors.newSingleThreadScheduledExecutor()
    private var ready = false

    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        try {
            startForeground(Notices.STATUS_ID, Notices.status(this, "starting"), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } catch (e: Exception) {
            app.store.log(Ev.ERROR, "Android refused the location service (${e.javaClass.simpleName})")
            stopSelf()
            return
        }
        running = true
        ready = true
        thread = HandlerThread("engine").apply { start() }
        handler = Handler(thread.looper)
        engine = Engine(this, handler, net, ::arm)
        handler.post { engine.begin() }
        registerReceiver(phone, IntentFilter().apply {
            addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
            addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED)
            addAction(LocationManager.MODE_CHANGED_ACTION)
            addAction(Intent.ACTION_SHUTDOWN)
        }, null, handler, Context.RECEIVER_NOT_EXPORTED)
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network, handler)
        arm()
    }

    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        if (!ready) return START_NOT_STICKY
        // Every start request must be answered with startForeground, also when the service already runs.
        try {
            startForeground(Notices.STATUS_ID, Notices.status(this, engine.modeText), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } catch (e: Exception) {
            app.store.log(Ev.ERROR, "Android refused the location service (${e.javaClass.simpleName})")
        }
        val action = i?.action
        handler.post {
            engine.wake(action == FIX_NOW)
            if (action == SEND_NOW) engine.send(true)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        if (ready) {
            running = false
            sensors()?.cancelTriggerSensor(motion, sensor())
            unregisterReceiver(phone)
            getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
            engine.end(byUser = !app.prefs.recording)
            thread.quitSafely()
        }
        net.shutdown()
        super.onDestroy()
    }

    private val phone = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.action == Intent.ACTION_SHUTDOWN) app.store.log(Ev.SHUTDOWN) else {
                engine.states()
                if (i.action == LocationManager.MODE_CHANGED_ACTION) engine.wake(true)
            }
        }
    }

    private val network = object : ConnectivityManager.NetworkCallback() {
        private var good = false
        override fun onCapabilitiesChanged(n: Network, caps: NetworkCapabilities) {
            wifi(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))
            val ok = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            if (ok && !good) engine.send(true)
            good = ok
        }
        override fun onLost(n: Network) { good = false; wifi(false) }
        private var onWifi = false
        private fun wifi(now: Boolean) {
            if (onWifi && !now) engine.wifiLost()
            onWifi = now
        }
    }

    // The motion sensor costs almost no battery and can wake a sleeping phone. It fires once, then must be set again.
    private fun sensors() = getSystemService(SensorManager::class.java)
    private fun sensor(): Sensor? = sensors()?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
    // Set again after each quiet fix as well: on one phone it went silent for days.
    private fun arm() {
        val s = sensor() ?: return
        sensors()?.cancelTriggerSensor(motion, s)
        if (sensors()?.requestTriggerSensor(motion, s) == true) return
        val said = app.store.lastEvent(Ev.SENSOR)?.at ?: 0
        if (System.currentTimeMillis() - said > DAY) app.store.log(Ev.SENSOR, "Android did not switch it on")
    }
    private val motion = object : TriggerEventListener() {
        override fun onTrigger(e: TriggerEvent?) {
            handler.post { engine.motion() }
            arm()
        }
    }

    companion object {
        const val FIX_NOW = "fix"
        const val SEND_NOW = "send"
        @Volatile var running = false
    }
}
