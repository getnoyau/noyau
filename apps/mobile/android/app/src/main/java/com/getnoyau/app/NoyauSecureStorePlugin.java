// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

// Session tokens of the app (src/secure-storage.js): AES-GCM under a non-exportable Android Keystore key,
// only the ciphertext in this app's private preferences. Same contract as NoyauSecureStorePlugin on iOS.
@CapacitorPlugin(name = "NoyauSecureStore")
public class NoyauSecureStorePlugin extends Plugin {
    private static final String ALIAS = "noyau-secure-store";
    private static final Pattern KEY = Pattern.compile("^[a-z0-9:._-]{1,80}$", Pattern.CASE_INSENSITIVE);
    private static final int MAX_VALUE = 64 * 1024;

    private SharedPreferences preferences() { return getContext().getSharedPreferences("noyau-secure-store", Context.MODE_PRIVATE); }

    private SecretKey secretKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        if (store.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry) store.getEntry(ALIAS, null)).getSecretKey();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return generator.generateKey();
    }

    private String key(PluginCall call) {
        String value = call.getString("key", "");
        if (value == null || !KEY.matcher(value).matches()) { call.reject("Clé invalide."); return null; }
        return value;
    }

    @PluginMethod
    public void get(PluginCall call) {
        String name = key(call); if (name == null) return;
        JSObject result = new JSObject();
        String stored = preferences().getString(name, null);
        if (stored == null) { result.put("value", null); call.resolve(result); return; }
        try {
            byte[] blob = Base64.decode(stored, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, blob, 0, 12));
            result.put("value", new String(cipher.doFinal(blob, 12, blob.length - 12), StandardCharsets.UTF_8));
        } catch (Exception error) {
            // Unreadable (key lost, data restored from another device): drop it, the person signs in again.
            preferences().edit().remove(name).commit();
            result.put("value", null);
        }
        call.resolve(result);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String name = key(call); if (name == null) return;
        String value = call.getString("value", null);
        if (value == null || value.length() > MAX_VALUE) { call.reject("Valeur invalide."); return; }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secretKey());
            byte[] iv = cipher.getIV(); byte[] data = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] blob = new byte[iv.length + data.length];
            System.arraycopy(iv, 0, blob, 0, iv.length); System.arraycopy(data, 0, blob, iv.length, data.length);
            if (!preferences().edit().putString(name, Base64.encodeToString(blob, Base64.NO_WRAP)).commit()) { call.reject("Écriture impossible."); return; }
            call.resolve();
        } catch (Exception error) { call.reject("Stockage sécurisé indisponible."); }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String name = key(call); if (name == null) return;
        preferences().edit().remove(name).commit();
        call.resolve();
    }
}
