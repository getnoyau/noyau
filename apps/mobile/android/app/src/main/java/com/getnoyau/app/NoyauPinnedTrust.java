// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.annotation.SuppressLint;
import java.net.Socket;
import java.security.KeyStore;
import java.security.cert.CertificateException;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509ExtendedTrustManager;

// Paired origin (IP:port with a Wi-Fi pin): the leaf key must equal the pin, nothing else is accepted.
// Any other origin: the platform trust manager, which applies network_security_config (system CAs only).
@SuppressLint("CustomX509TrustManager")
public final class NoyauPinnedTrust extends X509ExtendedTrustManager {
    private final X509ExtendedTrustManager platform;

    private NoyauPinnedTrust(X509ExtendedTrustManager platform) {
        this.platform = platform;
    }

    public static NoyauPinnedTrust create() throws Exception {
        TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        factory.init((KeyStore) null);
        for (TrustManager manager : factory.getTrustManagers()) {
            if (manager instanceof X509ExtendedTrustManager) return new NoyauPinnedTrust((X509ExtendedTrustManager) manager);
        }
        throw new IllegalStateException("No platform trust manager");
    }

    // A pinned computer is known by its key, not by a name: its address changes with the network. Only that exact key
    // stands in for the name; an origin without a pin keeps the platform's check.
    static HostnameVerifier names(HostnameVerifier platformNames) {
        return (host, session) -> {
            try {
                String expected = NoyauPins.pinned(NoyauPins.origin(host, session.getPeerPort()));
                if (expected == null) return platformNames.verify(host, session);
                Certificate leaf = session.getPeerCertificates()[0];
                return expected.equals(NoyauPins.measure(leaf));
            } catch (Exception error) {
                return false;
            }
        };
    }

    // CapacitorHttp's connections only take our socket factory (SSLPinning): their name check is the default one.
    private static boolean namesInstalled;

    public static synchronized void installNames() {
        if (namesInstalled) return;
        HttpsURLConnection.setDefaultHostnameVerifier(names(HttpsURLConnection.getDefaultHostnameVerifier()));
        namesInstalled = true;
    }

    // Returns true when the origin is pinned and the key matches; throws when pinned and it does not.
    private static boolean pinned(String host, int port, X509Certificate[] chain) throws CertificateException {
        if (host == null || chain == null || chain.length == 0) return false;
        String expected = NoyauPins.pinned(NoyauPins.origin(host, port));
        if (expected == null) return false;
        if (!expected.equals(NoyauPins.measure(chain[0]))) throw new CertificateException("Noyau certificate pin mismatch");
        return true;
    }

    private static String host(Socket socket) {
        return socket != null && socket.getInetAddress() != null ? socket.getInetAddress().getHostAddress() : null;
    }

    @Override
    public void checkServerTrusted(X509Certificate[] chain, String authType, Socket socket) throws CertificateException {
        if (pinned(host(socket), socket == null ? -1 : socket.getPort(), chain)) return;
        platform.checkServerTrusted(chain, authType, socket);
    }

    @Override
    public void checkServerTrusted(X509Certificate[] chain, String authType, SSLEngine engine) throws CertificateException {
        if (engine != null && pinned(engine.getPeerHost(), engine.getPeerPort(), chain)) return;
        platform.checkServerTrusted(chain, authType, engine);
    }

    @Override
    public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
        platform.checkServerTrusted(chain, authType);
    }

    @Override
    public void checkClientTrusted(X509Certificate[] chain, String authType, Socket socket) throws CertificateException {
        platform.checkClientTrusted(chain, authType, socket);
    }

    @Override
    public void checkClientTrusted(X509Certificate[] chain, String authType, SSLEngine engine) throws CertificateException {
        platform.checkClientTrusted(chain, authType, engine);
    }

    @Override
    public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
        platform.checkClientTrusted(chain, authType);
    }

    @Override
    public X509Certificate[] getAcceptedIssuers() {
        return platform.getAcceptedIssuers();
    }
}
