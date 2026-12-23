// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

// The real app on a device: a frame posts a real plugin call (Preferences.set), and native storage tells whether it ran.
@RunWith(AndroidJUnit4.class)
public class FrameGuardTest {
    private static final long TIMEOUT_MS = 30_000;
    private static final String CALL =
        "androidBridge.postMessage(JSON.stringify({ type: 'message', callbackId: '-1', pluginId: 'Preferences', methodName: 'set', options: { key: 'KEY', value: 'written' } }));";
    private ActivityScenario<MainActivity> app;
    private SharedPreferences storage;

    @Before
    public void open() throws Exception {
        storage = InstrumentationRegistry.getInstrumentation().getTargetContext().getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE);
        storage.edit().clear().commit();
        app = ActivityScenario.launch(MainActivity.class);
        waitFor("document.readyState === 'complete' && Boolean(window.Capacitor)");
    }

    @After
    public void close() { app.close(); }

    private String run(String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>("");
        app.onActivity((activity) -> activity.getBridge().getWebView().evaluateJavascript(script, (value) -> { result.set(value); done.countDown(); }));
        assertTrue("no answer from the page", done.await(TIMEOUT_MS, TimeUnit.MILLISECONDS));
        return result.get();
    }

    private void waitFor(String condition) throws Exception {
        long end = System.currentTimeMillis() + TIMEOUT_MS;
        while (!"true".equals(run(condition))) {
            assertTrue("timeout: " + condition, System.currentTimeMillis() < end);
            Thread.sleep(200);
        }
    }

    private String stored(String key) throws Exception {
        long end = System.currentTimeMillis() + 3_000;
        while (storage.getString(key, null) == null && System.currentTimeMillis() < end) Thread.sleep(100);
        return storage.getString(key, null);
    }

    // Loads html in the app's own preview page, with the sandbox of html-frame.jsx, and returns what the frame reports.
    private String preview(String script) throws Exception {
        String html = "<!doctype html><body><script>" + script + "</scr\" + \"ipt></body>";
        run("(() => { window.report = null; const frame = document.createElement('iframe'); frame.setAttribute('sandbox', 'allow-scripts');"
            + "window.addEventListener('message', (event) => { if (event.source !== frame.contentWindow) return;"
            + "if (event.data.type === 'noyau-frame:ready') frame.contentWindow.postMessage({ type: 'noyau-frame:render', html: \"" + html + "\" }, '*');"
            + "else if (event.data.report) window.report = event.data.report; });"
            + "frame.src = '/html-frame.html'; document.body.appendChild(frame); })()");
        waitFor("window.report !== null");
        return run("window.report");
    }

    @Test
    public void pluginCallFromPreviewIsDropped() throws Exception {
        run(CALL.replace("KEY", "main"));
        assertEquals("the app's own page still reaches its plugins", "written", stored("main"));

        // The listener is only given to the app's origin: a sandboxed frame, whose origin is opaque, gets no bridge at all.
        String report = preview("let sent = 'sent'; try { " + CALL.replace("KEY", "preview") + " } catch (error) { sent = error.name; }"
            + "parent.postMessage({ report: sent + '|' + typeof CapacitorCookiesAndroidInterface + '|' + self.origin }, '*');");
        assertEquals("\"ReferenceError|undefined|null\"", report);
        assertEquals("a plugin call from the preview ran", null, stored("preview"));
    }

    @Test
    public void pluginCallFromSameOriginFrameIsDropped() throws Exception {
        run("window.sent = null; const frame = document.createElement('iframe'); frame.src = '/html-frame.html';"
            + "frame.onload = () => { try { frame.contentWindow.eval(\"" + CALL.replace("KEY", "same-origin") + "\"); window.sent = 'sent'; } catch (error) { window.sent = String(error); } };"
            + "document.body.appendChild(frame);");
        waitFor("window.sent !== null");
        assertEquals("\"sent\"", run("window.sent"));
        assertEquals("a plugin call from a frame of the app's origin ran", null, stored("same-origin"));
    }

    private static WebResourceRequest frameRequest(String method, String url) {
        return new WebResourceRequest() {
            @Override public Uri getUrl() { return Uri.parse(url); }
            @Override public boolean isForMainFrame() { return false; }
            @Override public boolean isRedirect() { return false; }
            @Override public boolean hasGesture() { return false; }
            @Override public String getMethod() { return method; }
            @Override public Map<String, String> getRequestHeaders() { return Map.of(); }
        };
    }

    @Test
    public void framesNeitherPostThroughTheHttpProxyNorOpenAppsAlone() {
        app.onActivity((activity) -> {
            NoyauWebViewClient client = (NoyauWebViewClient) activity.getBridge().getWebViewClient();
            WebResourceResponse answer = client.shouldInterceptRequest(null, frameRequest("POST", "https://localhost/_capacitor_http_interceptor_?u=https%3A%2F%2Fexample.com%2F"));
            assertEquals(403, answer.getStatusCode());
            assertTrue(client.shouldOverrideUrlLoading(null, frameRequest("GET", "tel:123")));
        });
    }

    @Test
    public void theAppReportsIsolatedFrames() throws Exception {
        assertTrue(FrameGuard.isIsolated());
        run("window.info = null; Capacitor.nativePromise('NoyauLiveUi', 'info', {}).then((value) => { window.info = value; })");
        waitFor("window.info !== null");
        assertEquals("true", run("window.info.framesIsolated"));
    }
}
