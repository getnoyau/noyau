// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.webkit.SslErrorHandler;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.security.cert.X509Certificate;

// WebView loads from a server paired over the Wi-Fi: proceed only when the certificate key equals that origin's pin.
public class NoyauWebViewClient extends BridgeWebViewClient {
    public NoyauWebViewClient(Bridge bridge) {
        super(bridge);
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
