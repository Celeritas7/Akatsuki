package com.celeritas7.akatsuki.location.ui

import android.app.Activity
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Small helpers for plain Android views, so that the app needs no libraries. */
fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

/** A scrolling column that stays clear of the status bar, the title bar and the keyboard. */
fun Activity.column(): LinearLayout {
    val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(12), dp(20), dp(32)) }
    // Dark clock and icons on the light theme; without this they are white on white.
    val dark = resources.configuration.isNightModeActive
    setContentView(ScrollView(this).apply {
        isFillViewport = true
        clipToPadding = false
        addView(box)
        setOnApplyWindowInsetsListener { v, i ->
            val b = i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout())
            val bar = actionBar?.height ?: 0
            v.setPadding(b.left, b.top + bar, b.right, b.bottom)
            i
        }
        // The title bar has no height until the first layout.
        addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
            val want = (v.rootWindowInsets?.getInsets(WindowInsets.Type.systemBars())?.top ?: 0) + (actionBar?.height ?: 0)
            if (v.paddingTop != want) v.post { v.requestApplyInsets() }
        }
    })
    val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
    window.insetsController?.setSystemBarsAppearance(if (dark) 0 else light, light)
    return box
}

fun LinearLayout.text(s: CharSequence, size: Float = 15f, bold: Boolean = false, top: Int = 4): TextView = TextView(context).also {
    it.text = s; it.textSize = size
    if (bold) it.typeface = Typeface.DEFAULT_BOLD
    addView(it, LinearLayout.LayoutParams(-1, -2).apply { topMargin = context.dp(top) })
}

fun LinearLayout.heading(s: String) = text(s, 18f, true, 24).apply { isAccessibilityHeading = true }

fun LinearLayout.button(s: String, onClick: () -> Unit): Button = Button(context).also {
    it.text = s; it.isAllCaps = false; it.setOnClickListener { onClick() }
    addView(it, LinearLayout.LayoutParams(-2, -2).apply { topMargin = context.dp(4) })
}

/** Fixes per hour of today, 24 bars with the count on top. */
class HourChart(c: Context, private val counts: IntArray, private val nowHour: Int) : View(c) {
    private val bar = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFC2410C.toInt() }
    private val none = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x55888888 }
    private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF888888.toInt(); textAlign = Paint.Align.CENTER; textSize = 9 * c.resources.displayMetrics.scaledDensity
    }

    init {
        contentDescription = "Fixes per hour today: " + (0..nowHour).joinToString { "$it:00, ${counts[it]}" }
    }

    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), context.dp(120))

    override fun onDraw(c: Canvas) {
        val slot = width / 24f
        val top = label.textSize * 1.4f
        val base = height - top
        val max = maxOf(counts.max(), 1)
        for (h in 0..23) {
            val x = h * slot
            if (h <= nowHour) {
                val y = base - (base - top) * counts[h] / max
                if (counts[h] == 0) c.drawRect(x + slot * .15f, base - context.dp(2), x + slot * .85f, base, none)
                else c.drawRect(x + slot * .15f, y, x + slot * .85f, base, bar)
                c.drawText("${counts[h]}", x + slot / 2, y - context.dp(2), label)
            }
            if (h % 3 == 0) c.drawText("$h", x + slot / 2, height - context.dp(2).toFloat(), label)
        }
    }
}
