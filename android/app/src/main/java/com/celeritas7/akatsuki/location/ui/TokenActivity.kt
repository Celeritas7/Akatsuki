package com.celeritas7.akatsuki.location.ui

import android.app.Activity
import android.os.Bundle
import android.text.InputType
import android.view.WindowManager
import android.widget.EditText
import android.widget.TextView
import com.celeritas7.akatsuki.location.Control
import com.celeritas7.akatsuki.location.Http
import com.celeritas7.akatsuki.location.LocationService
import com.celeritas7.akatsuki.location.Notices
import com.celeritas7.akatsuki.location.app
import com.celeritas7.akatsuki.location.core.Ev
import com.celeritas7.akatsuki.location.core.Reply
import kotlin.concurrent.thread

class TokenActivity : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        // Blocks screenshots, screen recording and the preview in the recent apps list.
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val box = column()
        box.text(if (app.token.exists) "A token is saved. It cannot be shown again. You can replace it here." else "Paste the token for this phone. You need to do this once.")
        val field = EditText(this).apply {
            hint = "Token"
            // Hidden while typing, and the keyboard does not learn it.
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSaveEnabled = false
            importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO
        }
        box.addView(field)
        lateinit var result: TextView
        box.button("Check and save") {
            val t = field.text.toString().trim()
            if (t.isEmpty()) return@button
            result.text = "Checking…"
            thread {
                val r = Http(this).checkToken(t)
                val refused = r is Reply.Http && r.code == 401
                if (!refused) {
                    app.token.save(t)
                    app.store.set("blocked", 0)
                    app.store.log(Ev.TOKEN_SAVED)
                    Notices.clear(this, Notices.TOKEN)
                }
                runOnUiThread {
                    if (!refused) { field.text.clear(); if (!isDestroyed) Control.start(this, LocationService.SEND_NOW) }
                    result.text = when {
                        refused -> "The server refused this token. It was not saved."
                        r is Reply.Http && r.code == 200 -> "The server accepted the token. It is saved."
                        else -> "Saved, but the server could not be reached to check it."
                    }
                }
            }
        }
        result = box.text("", top = 12).apply { accessibilityLiveRegion = android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE }
        box.text("The token is encrypted on this phone. It is never written to the log. If you copied it from another app, clear your clipboard afterwards.")
    }
}
