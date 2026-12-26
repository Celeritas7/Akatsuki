package com.celeritas7.akatsuki.location

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** The token, encrypted with a key that stays inside the phone's Android Keystore. It is never shown again. */
class TokenStore(context: Context) {
    private val p = context.getSharedPreferences("secret", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
        }.generateKey()
    }

    val exists: Boolean get() = p.contains("data")

    fun save(token: String) {
        val c = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        p.edit().putString("iv", b64(c.iv)).putString("data", b64(c.doFinal(token.trim().toByteArray()))).commit()
    }

    /** Null when there is no token, or when the phone can no longer decrypt it (then it must be typed again). */
    fun read(): String? = try {
        val iv = Base64.decode(p.getString("iv", null)!!, Base64.NO_WRAP)
        val data = Base64.decode(p.getString("data", null)!!, Base64.NO_WRAP)
        val c = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
        String(c.doFinal(data))
    } catch (_: Exception) { null }

    private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.NO_WRAP)

    private companion object {
        const val ALIAS = "akatsuki-token"
        const val CIPHER = "AES/GCM/NoPadding"
    }
}
