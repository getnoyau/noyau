// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

// Live interface (shared/native-ui.js): the web UI downloaded from the user's server, sha256-checked by the app, lives in
// files/NoCloud/ionic_built_snapshots/<name> and is loaded with Capacitor's WebView plugin. This plugin adds the store
// profile of the binary and a start watchdog: a UI loaded with arm() must call ready() within the timeout, else the
// previous UI that started comes back, then the bundled one. Only HTML/JS/CSS is loaded this way, never native code.
// Nothing downloaded is loaded unless signed by the server key the bundled UI pinned (LiveUiSignature).
@CapacitorPlugin(name = "NoyauLiveUi")
public class NoyauLiveUiPlugin extends Plugin {
    // Native level of this binary: NATIVE_UI_API in shared/native-ui.js.
    static final int API = 3;
    private static final String PREFS = "NoyauLiveUi";
    private static final String FAILED = "failed";
    private static final String PUBLIC_KEY = "publicKey";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String trialPath;
    private String fallbackPath;
    private int generation = 0;

    static File snapshotsRoot(Context context) {
        return new File(new File(context.getFilesDir(), "NoCloud"), "ionic_built_snapshots");
    }

    static boolean isSnapshot(Context context, String path) {
        if (path == null || path.isEmpty()) return false;
        try {
            File folder = new File(path).getCanonicalFile();
            File parent = folder.getParentFile();
            return parent != null && parent.equals(snapshotsRoot(context).getCanonicalFile()) && new File(folder, "index.html").isFile();
        } catch (IOException error) {
            return false;
        }
    }

    static String pinnedKey(Context context) {
        return context.getSharedPreferences(PREFS, Activity.MODE_PRIVATE).getString(PUBLIC_KEY, "");
    }

    // A downloaded UI that may be loaded: complete, signed by the pinned key, every file as signed.
    static boolean verified(Context context, String path) {
        if (!isSnapshot(context, path)) return false;
        String key = pinnedKey(context);
        if (key.isEmpty()) return false;
        try {
            return LiveUiSignature.verify(new File(path), Base64.decode(key, Base64.NO_WRAP));
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    // Called before the bridge starts: a persisted live UI that lost its files, or whose files or signature no
    // longer match, would open a blank or altered app. The bundled UI opens instead.
    static void dropBrokenPersistedUi(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
        String path = prefs.getString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, null);
        if (path != null && !path.isEmpty() && path.startsWith(snapshotsRoot(context).getPath()) && !verified(context, path)) {
            prefs.edit().remove(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH).apply();
        }
    }

    // Written by scripts/build-mobile.mjs: { store, noyauHome }.
    private JSObject profile() {
        JSObject profile = new JSObject();
        try (InputStream input = getContext().getAssets().open("public/native-profile.json")) {
            byte[] bytes = new byte[Math.min(input.available() + 1, 4096)];
            int length = input.read(bytes);
            JSONObject json = new JSONObject(new String(bytes, 0, Math.max(length, 0), StandardCharsets.UTF_8));
            if (json.has("store")) profile.put("store", json.optBoolean("store"));
            if (json.has("noyauHome")) profile.put("noyauHome", json.optBoolean("noyauHome"));
        } catch (Exception ignored) {
            // No profile: a build made before live interfaces, or a development build.
        }
        return profile;
    }

    private List<String> failed() {
        List<String> list = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(getContext().getSharedPreferences(PREFS, Activity.MODE_PRIVATE).getString(FAILED, "[]"));
            for (int index = 0; index < array.length(); index++) list.add(array.getString(index));
        } catch (Exception ignored) {
            // Unreadable list: start again from an empty one.
        }
        return list;
    }

    @PluginMethod
    public void info(PluginCall call) {
        handler.post(() -> {
            String path = bridge.getServerBasePath();
            JSObject result = new JSObject();
            result.put("api", API);
            result.put("platform", "android");
            result.put("instance", bridge.getConfig().getServerUrl() != null);
            result.put("root", snapshotsRoot(getContext()).getPath());
            result.put("path", path == null ? "" : path);
            result.put("bundled", !isSnapshot(getContext(), path));
            result.put("framesIsolated", FrameGuard.isIsolated());
            result.put("trial", trialPath == null ? "" : trialPath);
            result.put("failed", new JSArray(failed()));
            result.put("publicKey", pinnedKey(getContext()));
            result.put("profile", profile());
            String version = "";
            try { version = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName; } catch (Exception ignored) { }
            result.put("appVersion", version);
            call.resolve(result);
        });
    }

    // Called right before WebView.setServerBasePath(path).
    @PluginMethod
    public void arm(PluginCall call) {
        String path = call.getString("path");
        if (!isSnapshot(getContext(), path)) { call.reject("Interface téléchargée introuvable."); return; }
        if (!verified(getContext(), path)) { call.reject("Signature de l'interface refusée.", "signature"); return; }
        int timeout = Math.min(Math.max(call.getInt("timeoutMs", 20000), 5000), 120000);
        handler.post(() -> {
            String current = bridge.getServerBasePath();
            start(path, isSnapshot(getContext(), current) && !path.equals(current) ? current : null, timeout);
            call.resolve();
        });
    }

    // Only the bundled UI pins the server key: a downloaded UI cannot vouch for the next one.
    @PluginMethod
    public void pin(PluginCall call) {
        String key = call.getString("publicKey", "");
        handler.post(() -> {
            if (isSnapshot(getContext(), bridge.getServerBasePath())) { call.reject("Clé épinglée seulement depuis l'interface de l'app."); return; }
            byte[] spki;
            try { spki = Base64.decode(key, Base64.NO_WRAP); } catch (IllegalArgumentException error) { spki = null; }
            if (spki == null || LiveUiSignature.publicKey(spki) == null) { call.reject("Clé publique invalide."); return; }
            getContext().getSharedPreferences(PREFS, Activity.MODE_PRIVATE).edit().putString(PUBLIC_KEY, key).apply();
            call.resolve();
        });
    }

    // Back to the bundled UI, always safe: used when the paired server's key changed.
    @PluginMethod
    public void reset(PluginCall call) {
        handler.post(() -> {
            generation += 1;
            trialPath = null;
            fallbackPath = null;
            getContext().getSharedPreferences(com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE).edit().remove(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH).apply();
            bridge.setServerAssetPath("public");
            call.resolve();
        });
    }

    @PluginMethod
    public void ready(PluginCall call) {
        handler.post(() -> {
            generation += 1;
            trialPath = null;
            fallbackPath = null;
            call.resolve();
        });
    }

    private void start(String path, String fallback, int timeout) {
        generation += 1;
        trialPath = path;
        fallbackPath = fallback;
        watch(generation, timeout);
    }

    // A paused activity does not run the page: the clock only counts while the app is in the foreground.
    private void watch(int token, int timeout) {
        handler.postDelayed(() -> {
            if (generation != token || trialPath == null) return;
            if (getActivity() == null || !getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) { watch(token, timeout); return; }
            rollback(trialPath, timeout);
        }, timeout);
    }

    private void rollback(String failedPath, int timeout) {
        String name = new File(failedPath).getName();
        List<String> list = failed();
        if (!list.contains(name)) list.add(name);
        List<String> kept = list.subList(Math.max(0, list.size() - 20), list.size());
        getContext().getSharedPreferences(PREFS, Activity.MODE_PRIVATE).edit().putString(FAILED, new JSONArray(kept).toString()).apply();
        Logger.warn("NoyauLiveUi", "Interface " + name + " non démarrée : retour à la précédente.");
        SharedPreferences webPrefs = getContext().getSharedPreferences(com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
        String previous = fallbackPath;
        if (previous != null && verified(getContext(), previous)) {
            webPrefs.edit().putString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, previous).apply();
            start(previous, null, timeout);
            bridge.setServerBasePath(previous);
            return;
        }
        generation += 1;
        trialPath = null;
        fallbackPath = null;
        webPrefs.edit().remove(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH).apply();
        bridge.setServerAssetPath("public");
    }
}
