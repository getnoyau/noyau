// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

// Codes partagés avec iOS (BiometricVaultPlugin.swift) et src/biometric-errors.js :
// CANCELLED, FAILED, LOCKOUT, LOCKOUT_PERMANENT, INVALIDATED, NOT_ENROLLED, NO_PASSCODE, UNAVAILABLE, VAULT, BUSY.
// Comme sur iOS, pas de repli sur le code de l'appareil : seule une biométrie forte (classe 3) déchiffre le secret.
@CapacitorPlugin(name = "BiometricVault")
public class BiometricVaultPlugin extends Plugin {
    private static final int STRONG = BiometricManager.Authenticators.BIOMETRIC_STRONG;
    private volatile boolean busy = false;

    private static final class VaultException extends Exception {
        final String code;
        VaultException(String code) { super(code); this.code = code; }
    }

    private SharedPreferences preferences() { return getContext().getSharedPreferences("noyau-biometric-vault", Context.MODE_PRIVATE); }
    private String alias(PluginCall call) throws VaultException {
        String scope = call.getString("scope", "");
        if (scope == null || scope.length() < 8 || scope.length() > 300) throw new VaultException("VAULT");
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(scope.getBytes(StandardCharsets.UTF_8));
            return "noyau-bio-" + Base64.encodeToString(hash, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        } catch (Exception error) { throw new VaultException("VAULT"); }
    }
    private KeyStore keys() throws Exception { KeyStore keys = KeyStore.getInstance("AndroidKeyStore"); keys.load(null); return keys; }
    private void forget(String name) {
        try { KeyStore store = keys(); if (store.containsAlias(name)) store.deleteEntry(name); } catch (Exception ignored) { }
        preferences().edit().remove(name + ":iv").remove(name + ":data").commit();
    }
    private String text(PluginCall call, String key, String fallback, int max) {
        String value = call.getString(key, "");
        return value == null || value.isEmpty() || value.length() > max ? fallback : value;
    }

    // Le système ne dit pas quel capteur fort servira : on nomme le seul présent, sinon « biométrie ».
    private String kind() {
        PackageManager packages = getContext().getPackageManager();
        boolean finger = packages.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT);
        boolean face = Build.VERSION.SDK_INT >= 29 && packages.hasSystemFeature(PackageManager.FEATURE_FACE);
        boolean iris = Build.VERSION.SDK_INT >= 29 && packages.hasSystemFeature(PackageManager.FEATURE_IRIS);
        if (finger && !face && !iris) return "fingerprint";
        if (face && !finger && !iris) return "face";
        return "biometric";
    }
    private String label(String kind) { return "fingerprint".equals(kind) ? "Empreinte" : "face".equals(kind) ? "Reconnaissance faciale" : "Biométrie"; }

    private boolean deviceSecure() {
        KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        return keyguard == null || keyguard.isDeviceSecure();
    }
    // null : biométrie forte prête.
    private String availability() {
        if (!deviceSecure()) return "NO_PASSCODE";
        int result = BiometricManager.from(getContext()).canAuthenticate(STRONG);
        if (result == BiometricManager.BIOMETRIC_SUCCESS) return null;
        if (result == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) return "NOT_ENROLLED";
        return "UNAVAILABLE";
    }
    private static String promptCode(int code) {
        switch (code) {
            case BiometricPrompt.ERROR_USER_CANCELED:
            case BiometricPrompt.ERROR_NEGATIVE_BUTTON:
            case BiometricPrompt.ERROR_CANCELED:
            case BiometricPrompt.ERROR_TIMEOUT: return "CANCELLED";
            case BiometricPrompt.ERROR_LOCKOUT: return "LOCKOUT";
            case BiometricPrompt.ERROR_LOCKOUT_PERMANENT: return "LOCKOUT_PERMANENT";
            case BiometricPrompt.ERROR_NO_BIOMETRICS: return "NOT_ENROLLED";
            case BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL: return "NO_PASSCODE";
            case BiometricPrompt.ERROR_UNABLE_TO_PROCESS: return "FAILED";
            default: return "UNAVAILABLE";
        }
    }

    @PluginMethod public void status(PluginCall call) {
        String reason = availability(); String kind = kind();
        JSObject value = new JSObject();
        value.put("available", reason == null); value.put("kind", kind); value.put("label", label(kind)); value.put("reason", reason == null ? "" : reason);
        value.put("code", BiometricManager.from(getContext()).canAuthenticate(STRONG));
        call.resolve(value);
    }
    @PluginMethod public void enroll(PluginCall call) { operate(call, true); }
    @PluginMethod public void unlock(PluginCall call) { operate(call, false); }
    private void operate(PluginCall call, boolean enrolling) {
        FragmentActivity activity = getActivity();
        if (activity == null) { call.reject("Biométrie indisponible.", "UNAVAILABLE"); return; }
        activity.runOnUiThread(() -> {
            if (busy) { call.reject("Authentification déjà en cours.", "BUSY"); return; }
            String unavailable = availability();
            if (unavailable != null) { call.reject("Biométrie indisponible.", unavailable); return; }
            busy = true;
            String name = null;
            try {
                name = alias(call); KeyStore store = keys(); Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                String secret = call.getString("value", "");
                if (enrolling) {
                    if (secret == null || secret.length() < 20 || secret.length() > 4096) throw new VaultException("VAULT");
                    if (store.containsAlias(name)) store.deleteEntry(name);
                    KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(name, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setUserAuthenticationRequired(true);
                    if (Build.VERSION.SDK_INT >= 30) spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
                    else spec.setUserAuthenticationValidityDurationSeconds(-1);
                    // Nouvelle empreinte ou nouveau visage : la clé devient inutilisable (équivalent de .biometryCurrentSet).
                    if (Build.VERSION.SDK_INT >= 24) spec.setInvalidatedByBiometricEnrollment(true);
                    KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"); generator.init(spec.build()); generator.generateKey();
                    cipher.init(Cipher.ENCRYPT_MODE, (SecretKey) store.getKey(name, null));
                } else {
                    String iv = preferences().getString(name + ":iv", null);
                    if (iv == null || !store.containsAlias(name)) throw new VaultException("INVALIDATED");
                    cipher.init(Cipher.DECRYPT_MODE, (SecretKey) store.getKey(name, null), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
                }
                final String entry = name;
                BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationError(int code, CharSequence message) { busy = false; call.reject("Authentification refusée.", promptCode(code)); }
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        try {
                            Cipher approved = result.getCryptoObject() == null ? null : result.getCryptoObject().getCipher(); if (approved == null) throw new VaultException("VAULT");
                            JSObject value = new JSObject();
                            if (enrolling) {
                                byte[] encrypted = approved.doFinal(secret.getBytes(StandardCharsets.UTF_8));
                                if (!preferences().edit().putString(entry + ":iv", Base64.encodeToString(approved.getIV(), Base64.NO_WRAP)).putString(entry + ":data", Base64.encodeToString(encrypted, Base64.NO_WRAP)).commit()) throw new VaultException("VAULT");
                            } else {
                                String encrypted = preferences().getString(entry + ":data", "");
                                value.put("value", new String(approved.doFinal(Base64.decode(encrypted, Base64.NO_WRAP)), StandardCharsets.UTF_8));
                            }
                            busy = false; call.resolve(value);
                        } catch (Exception error) { busy = false; call.reject("Coffre biométrique illisible.", "VAULT"); }
                    }
                });
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(text(call, "title", enrolling ? "Activer le déverrouillage" : "Déverrouiller Noyau", 60))
                    .setSubtitle(text(call, "reason", enrolling ? "Confirme ton identité pour activer le déverrouillage de Noyau." : "Confirme ton identité pour ouvrir Noyau.", 160))
                    .setAllowedAuthenticators(STRONG).setNegativeButtonText(text(call, "cancel", "Annuler", 40)).setConfirmationRequired(false).build();
                prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
            } catch (KeyPermanentlyInvalidatedException error) {
                busy = false; if (name != null) forget(name); call.reject("Biométrie modifiée sur l'appareil.", "INVALIDATED");
            } catch (VaultException error) {
                busy = false; if (name != null && "INVALIDATED".equals(error.code)) forget(name); call.reject("Coffre biométrique indisponible.", error.code);
            } catch (Exception error) { busy = false; call.reject("Coffre biométrique indisponible.", "VAULT"); }
        });
    }
    @PluginMethod public void clear(PluginCall call) {
        try { String name = alias(call); if (busy) { call.reject("Authentification déjà en cours.", "BUSY"); return; } KeyStore store = keys(); if (store.containsAlias(name)) store.deleteEntry(name); preferences().edit().remove(name + ":iv").remove(name + ":data").commit(); call.resolve(); }
        catch (Exception error) { call.reject("Suppression du coffre impossible.", "VAULT"); }
    }
}
