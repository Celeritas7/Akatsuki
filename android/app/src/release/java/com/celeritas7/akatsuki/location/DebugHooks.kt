package com.celeritas7.akatsuki.location

import android.content.Context

/** The installed app always uses the built-in address. Only the emulator test build can change it. */
object DebugHooks { fun endpoint(@Suppress("UNUSED_PARAMETER") c: Context): String? = null }
