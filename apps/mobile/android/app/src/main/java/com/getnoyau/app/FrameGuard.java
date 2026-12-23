// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.webkit.WebView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;

// Agent HTML previews and plugins run in frames. Capacitor drops their messages only when it uses a WebMessageListener:
// on an old WebView, or if that listener is refused, androidBridge is a JavaScript interface, present in every frame.
final class FrameGuard {
    private static final String PROBE = "noyauFrameProbe";
    private static boolean isolated = false;

    private FrameGuard() {}

    // The web UI runs previews only when this is true.
    static boolean isIsolated() { return isolated; }

    static void install(Bridge bridge) {
        WebView webView = bridge.getWebView();
        // Lets any frame write the app's cookies. The app never writes document.cookie: it uses the plugin's own methods.
        webView.removeJavascriptInterface("CapacitorCookiesAndroidInterface");
        isolated = !bridge.getConfig().isUsingLegacyBridge() && acceptsListener(bridge, webView);
    }

    // Capacitor hides which path it took: a listener with the same origins succeeds or fails like its own (MessageHandler).
    private static boolean acceptsListener(Bridge bridge, WebView webView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false;
        try {
            WebViewCompat.addWebMessageListener(webView, PROBE, bridge.getAllowedOriginRules(), (view, message, origin, isMainFrame, reply) -> {});
            WebViewCompat.removeWebMessageListener(webView, PROBE);
            return true;
        } catch (Exception error) {
            return false;
        }
    }
}
