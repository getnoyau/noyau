// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.Set;

// WebView loads from a server paired over the Wi-Fi: proceed only when the certificate key equals that origin's pin.
public class NoyauWebViewClient extends BridgeWebViewClient {
    // Methods Capacitor's fetch (native-bridge.js) sends to its HTTP proxy; it sends the others through the bridge.
    private static final Set<String> PROXY_METHODS = Set.of("GET", "HEAD", "OPTIONS", "TRACE");

    public NoyauWebViewClient(Bridge bridge) {
        super(bridge);
    }

    // The proxy adds the app's cookies and drops the Origin the server checks: without this, any frame could post as the user.
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String path = request.getUrl().getPath();
        if (path != null && path.startsWith(Bridge.CAPACITOR_HTTP_INTERCEPTOR_START) && !PROXY_METHODS.contains(request.getMethod())) {
            return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
        return super.shouldInterceptRequest(view, request);
    }

    // A frame opens another app only after a tap, never by itself.
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (!request.isForMainFrame() && !request.hasGesture()) return true;
        return super.shouldOverrideUrlLoading(view, request);
    }

    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && error != null && error.getCertificate() != null) {
            Uri url = Uri.parse(error.getUrl());
            X509Certificate certificate = error.getCertificate().getX509Certificate();
            int port = url.getPort() == -1 ? 443 : url.getPort();
            String expected = url.getHost() == null ? null : NoyauPins.pinned(NoyauPins.origin(url.getHost(), port));
            if ("https".equals(url.getScheme()) && certificate != null && expected != null && expected.equals(NoyauPins.measure(certificate))) {
                handler.proceed();
                return;
            }
        }
        handler.cancel();
    }
}
