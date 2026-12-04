// SPDX-License-Identifier: AGPL-3.0-only
package io.ionic.sslpinning;

import android.annotation.SuppressLint;
import com.getcapacitor.Bridge;
import com.getnoyau.app.NoyauPinnedTrust;
import java.net.URL;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;

// Capacitor's reflective SSL hook (HttpRequestHandler / CapacitorHttpUrlConnection): every CapacitorHttp request
// gets a trust manager that enforces the Wi-Fi pin for paired origins and keeps the default trust everywhere else.
public class SSLPinning {
    private static SSLSocketFactory factory;

    @SuppressLint("CustomX509TrustManager")
    public synchronized SSLSocketFactory getSSLSocketFactory(Bridge bridge) {
        if (factory != null) return factory;
        try {
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(null, new TrustManager[] { NoyauPinnedTrust.create() }, null);
            factory = context.getSocketFactory();
        } catch (Exception error) {
            return null;
        }
        return factory;
    }

    public Boolean isDomainExcluded(Bridge bridge, URL url) {
        return false;
    }
}
