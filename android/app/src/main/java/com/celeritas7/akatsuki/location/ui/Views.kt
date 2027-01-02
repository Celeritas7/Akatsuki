package com.celeritas7.akatsuki.location.ui

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.celeritas7.akatsuki.location.R
import com.celeritas7.akatsuki.location.core.DAY
import com.celeritas7.akatsuki.location.core.Seg
import com.celeritas7.akatsuki.location.core.SegKind

/** Small helpers for plain Android views, so that the app needs no libraries. */
fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

/** The screens are always dark, so the clock and the icons must always be light. */
fun Activity.lightBarIcons() {
    val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
    window.insetsController?.setSystemBarsAppearance(0, light)
}

fun Context.font(bold: Boolean): Typeface = resources.getFont(if (bold) R.font.outfit_semibold else R.font.outfit)
fun Context.round(color: Int, r: Int) = GradientDrawable().apply { setColor(getColor(color)); cornerRadius = dp(r).toFloat() }

/** A scrolling column that stays clear of the status bar, the title bar and the keyboard. */
fun Activity.column(): LinearLayout {
    val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(12), dp(20), dp(32)) }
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
    lightBarIcons()
    return box
}

fun LinearLayout.text(s: CharSequence, size: Float = 15f, bold: Boolean = false, top: Int = 4, color: Int = R.color.ink): TextView = TextView(context).also {
    it.text = s; it.textSize = size; it.typeface = context.font(bold); it.setTextColor(context.getColor(color))
    addView(it, LinearLayout.LayoutParams(-1, -2).apply { topMargin = context.dp(top) })
}

fun LinearLayout.heading(s: String) = text(s, 18f, true, 24).apply { isAccessibilityHeading = true }

/** [main]: the one thing to do next, across the whole width. */
fun LinearLayout.button(s: String, main: Boolean = false, onClick: () -> Unit): Button = Button(context).also {
    it.text = s; it.isAllCaps = false; it.textSize = if (main) 16f else 15f
    it.typeface = context.font(true)
    it.setTextColor(context.getColor(if (main) R.color.on_out else R.color.out_text))
    it.background = RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), context.round(if (main) R.color.out else R.color.out_soft, 12), null)
    it.stateListAnimator = null
    it.minHeight = context.dp(48); it.minimumHeight = context.dp(48)
    it.setPadding(context.dp(16), context.dp(8), context.dp(16), context.dp(8))
    it.setOnClickListener { onClick() }
    addView(it, LinearLayout.LayoutParams(if (main) -1 else -2, -2).apply { topMargin = context.dp(if (main) 16 else 8) })
}

fun LinearLayout.line() = addView(View(context).apply { setBackgroundColor(context.getColor(R.color.line)) }, LinearLayout.LayoutParams(-1, context.dp(1)))

/** Green for a saved place, orange for out, red stripes for nothing recorded. The stripes also work without colour. */
private fun Context.paint(k: SegKind) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    when (k) {
        SegKind.PLACE -> color = getColor(R.color.place)
        SegKind.STOP, SegKind.MOVE -> color = getColor(R.color.out)
        SegKind.GAP -> {
            val step = dp(3).toFloat()
            val red = getColor(R.color.gap); val dark = getColor(R.color.gap_soft)
            shader = LinearGradient(0f, 0f, step * 2, step * 2, intArrayOf(red, red, dark, dark), floatArrayOf(0f, .4f, .4f, 1f), Shader.TileMode.REPEAT)
        }
    }
}

class Dot(c: Context, kind: SegKind) : View(c) {
    private val paint = c.paint(kind)
    override fun onDraw(c: Canvas) = c.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), width / 3f, width / 3f, paint)
}

/** The day from 0:00 to 24:00 as one bar. The list below it says the same in words. */
class DayBar(c: Context, private val day: List<Seg>, private val start: Long) : View(c) {
    private val paints = SegKind.entries.associateWith { k -> c.paint(k).apply { isAntiAlias = false } }
    private val empty = Paint().apply { color = c.getColor(R.color.empty) }
    private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = c.getColor(R.color.quiet); typeface = c.font(false); textSize = c.dp(12).toFloat() }
    private val clip = Path()

    init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), context.dp(54))

    override fun onDraw(c: Canvas) {
        val bar = context.dp(34).toFloat()
        val w = width.toFloat()
        val r = context.dp(8).toFloat()
        clip.reset(); clip.addRoundRect(0f, 0f, w, bar, r, r, Path.Direction.CW)
        c.save(); c.clipPath(clip)
        c.drawRect(0f, 0f, w, bar, empty)
        for (s in day) {
            val a = (s.from - start) * w / DAY
            // A short stop must still be visible.
            c.drawRect(a, 0f, maxOf((s.to - start) * w / DAY, a + context.dp(2)), bar, paints.getValue(s.kind))
        }
        c.restore()
        for (h in 0..24 step 6) {
            label.textAlign = when (h) { 0 -> Paint.Align.LEFT; 24 -> Paint.Align.RIGHT; else -> Paint.Align.CENTER }
            c.drawText("$h:00", w * h / 24, height - context.dp(3).toFloat(), label)
        }
    }
}
