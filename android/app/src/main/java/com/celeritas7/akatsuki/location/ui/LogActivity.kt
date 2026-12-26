package com.celeritas7.akatsuki.location.ui

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import com.celeritas7.akatsuki.location.app
import com.celeritas7.akatsuki.location.core.DAY
import com.celeritas7.akatsuki.location.core.stamp
import java.time.LocalDate

class LogActivity : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val box = column()
        box.button("Export the full log as a text file") {
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).setType("text/plain").addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_TITLE, "akatsuki-location-${LocalDate.now()}.txt"), 1)
        }
        box.text("The file contains no coordinates, no place names and no token.")
        val events = app.store.events(System.currentTimeMillis() - 3 * DAY).takeLast(300).reversed()
        box.heading("Last 3 days")
        if (events.isEmpty()) box.text("Nothing yet.")
        for (e in events) box.text("${stamp(e.at)}  ${e.type.text}" + if (e.detail.isEmpty()) "" else ": ${e.detail}", 13f)
    }

    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        val uri = data?.data ?: return
        if (result != RESULT_OK) return
        val ok = try {
            contentResolver.openOutputStream(uri, "wt")!!.use { it.write(app.store.export().toByteArray()) }
            true
        } catch (_: Exception) { false }
        Toast.makeText(this, if (ok) "Log saved." else "The log could not be saved.", Toast.LENGTH_LONG).show()
    }
}
