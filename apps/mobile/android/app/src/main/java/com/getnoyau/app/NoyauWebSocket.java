// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import java.security.cert.Certificate;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

// The app's live sockets to a computer paired by key, which the WebView's own WebSocket cannot trust. No Android API here:
// the TLS rules are tested on a plain JVM (test/android-pinned-socket.test.js).
public final class NoyauWebSocket {
    public interface Events {
        void open(String id);
        void message(String id, String text);
        void close(String id);
    }

    // Listed before the socket exists: a failure faster than newWebSocket returns is still reported and frees the id.
    private static final class Slot {
        volatile WebSocket socket;
    }

    private final WebSocket.Factory client;
    private final Events events;
    private final Map<String, Slot> sockets = new ConcurrentHashMap<>();

    NoyauWebSocket(WebSocket.Factory client, Events events) {
        this.client = client;
        this.events = events;
    }

    // `trust` is NoyauPinnedTrust: the pinned key for a paired origin, the system authorities for any other.
    public NoyauWebSocket(X509TrustManager trust, Events events) throws Exception {
        this(client(trust), events);
    }

    private static OkHttpClient client(X509TrustManager trust) throws Exception {
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[] { trust }, null);
        // A pinned computer is known by its key, not by a name: its address changes with the network.
        HostnameVerifier verifier = (host, session) -> {
            try {
                String expected = NoyauPins.pinned(NoyauPins.origin(host, session.getPeerPort()));
                if (expected == null) return HttpsURLConnection.getDefaultHostnameVerifier().verify(host, session);
                Certificate leaf = session.getPeerCertificates()[0];
                // Not java.util.Base64: Android 7 does not have it.
                return expected.equals(NoyauPins.measure(leaf));
            } catch (Exception error) {
                return false;
            }
        };
        return new OkHttpClient.Builder()
            .sslSocketFactory(context.getSocketFactory(), trust)
            .hostnameVerifier(verifier)
            .connectTimeout(10, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .followRedirects(false)
            .followSslRedirects(false)
            .build();
    }

    // Only a paired origin, over TLS, on the app's own socket paths.
    public static boolean allowed(String value) {
        if (value == null || !value.startsWith("wss://")) return false;
        HttpUrl url = HttpUrl.parse("https://" + value.substring(6));
        if (url == null || !url.username().isEmpty() || !url.password().isEmpty()) return false;
        String path = url.encodedPath();
        if (!path.startsWith("/ws/terminal/") && !path.equals("/ws/voice") && !path.equals("/ws/session-changes")) return false;
        return NoyauPins.pinned(NoyauPins.origin(url.host(), url.port())) != null;
    }

    public synchronized boolean connect(String id, String url) {
        if (id == null || id.length() > 80 || !allowed(url) || sockets.containsKey(id)) return false;
        Request request = new Request.Builder().url(url).header("Origin", "https://localhost").build();
        Slot slot = new Slot();
        sockets.put(id, slot);
        slot.socket = client.newWebSocket(request, new WebSocketListener() {
            @Override public void onOpen(WebSocket socket, Response response) { slot.socket = socket; events.open(id); }
            @Override public void onMessage(WebSocket socket, String text) { events.message(id, text); }
            @Override public void onMessage(WebSocket socket, ByteString bytes) { events.message(id, bytes.utf8()); }
            @Override public void onClosing(WebSocket socket, int code, String reason) { socket.close(1000, null); finish(id, slot); }
            @Override public void onClosed(WebSocket socket, int code, String reason) { finish(id, slot); }
            @Override public void onFailure(WebSocket socket, Throwable error, Response response) { finish(id, slot); }
        });
        return true;
    }

    private void finish(String id, Slot slot) {
        if (sockets.remove(id, slot)) events.close(id);
    }

    private WebSocket socket(String id) {
        Slot slot = sockets.get(id);
        return slot == null ? null : slot.socket;
    }

    public boolean send(String id, String text) {
        WebSocket socket = socket(id);
        return socket != null && socket.send(text);
    }

    public boolean send(String id, byte[] bytes) {
        WebSocket socket = socket(id);
        return socket != null && socket.send(ByteString.of(bytes));
    }

    public synchronized void close(String id) {
        Slot slot = sockets.remove(id);
        if (slot != null && slot.socket != null) slot.socket.close(1000, null);
    }

    public void closeAll() {
        for (String id : sockets.keySet()) close(id);
    }
}
