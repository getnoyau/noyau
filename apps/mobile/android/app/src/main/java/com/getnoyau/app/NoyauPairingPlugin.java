// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

// Wi-Fi pairing: Bonjour discovery (NsdManager), the pairing transport and the per-origin pin.
// The transport talks HTTP/1.1 over its own TLS socket so no cookie, cache or stored credential ever reaches an unverified server.
@CapacitorPlugin(name = "NoyauPairing")
public class NoyauPairingPlugin extends Plugin {
    private static final String SERVICE = "_noyau._tcp";
    private static final int MAX_BODY = 16_384;
    private static final int MAX_RESPONSE = 65_536;
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        NoyauPins.init(getContext());
    }

    @PluginMethod
    public void info(PluginCall call) {
        String name = null;
        try { name = Settings.Global.getString(getContext().getContentResolver(), Settings.Global.DEVICE_NAME); } catch (Exception ignored) {}
        JSObject result = new JSObject();
        result.put("device", name == null || name.trim().isEmpty() ? Build.MODEL : name);
        call.resolve(result);
    }

    private static URI target(String value, boolean pairingPath) {
        try {
            URI uri = new URI(value);
            if (!"https".equals(uri.getScheme()) || uri.getRawUserInfo() != null || uri.getRawQuery() != null) return null;
            if (!NoyauPins.isPrivateLan(uri.getHost()) || uri.getPort() < 1 || uri.getPort() > 65535) return null;
            if (pairingPath && (uri.getRawPath() == null || !uri.getRawPath().startsWith("/api/pairing/") || uri.getRawPath().contains(".."))) return null;
            return uri;
        } catch (Exception error) {
            return null;
        }
    }

    @SuppressLint({"CustomX509TrustManager", "TrustAllX509TrustManager"})
    private static SSLSocket open(URI uri) throws Exception {
        // Accepts any certificate on purpose: the pairing protocol (commitment + compared code) authenticates this key.
        TrustManager[] measureOnly = { new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType) {}
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType) {}
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        } };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, measureOnly, null);
        java.net.Socket socket = new java.net.Socket();
        socket.connect(new InetSocketAddress(uri.getHost(), uri.getPort()), 5000);
        socket.setSoTimeout(10_000);
        SSLSocket tls = (SSLSocket) context.getSocketFactory().createSocket(socket, uri.getHost(), uri.getPort(), true);
        tls.startHandshake();
        return tls;
    }

    private static String measure(SSLSocket socket, URI uri) throws Exception {
        String spki = NoyauPins.measure(socket.getSession().getPeerCertificates()[0]);
        if (spki == null) throw new IllegalStateException("Certificat illisible.");
        NoyauPins.observe(NoyauPins.origin(uri.getHost(), uri.getPort()), spki);
        return spki;
    }

    @PluginMethod
    public void post(PluginCall call) {
        URI uri = target(call.getString("url", ""), true);
        String body = call.getString("body");
        if (uri == null || body == null || body.getBytes(StandardCharsets.UTF_8).length > MAX_BODY) { call.reject("Adresse de connexion invalide."); return; }
        io.execute(() -> {
            try (SSLSocket socket = open(uri)) {
                String spki = measure(socket, uri);
                byte[] payload = body.getBytes(StandardCharsets.UTF_8);
                String head = "POST " + uri.getRawPath() + " HTTP/1.1\r\nHost: " + uri.getHost() + ":" + uri.getPort()
                    + "\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: " + payload.length + "\r\nConnection: close\r\n\r\n";
                OutputStream out = socket.getOutputStream();
                out.write(head.getBytes(StandardCharsets.US_ASCII));
                out.write(payload);
                out.flush();
                JSObject result = read(socket.getInputStream());
                result.put("spki", spki);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Serveur injoignable.");
            }
        });
    }

    // Minimal HTTP/1.1 response reader (Connection: close): status, then a Content-Length or chunked body.
    private static JSObject read(InputStream input) throws Exception {
        ByteArrayOutputStream raw = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        for (int count; (count = input.read(buffer)) != -1; ) {
            raw.write(buffer, 0, count);
            if (raw.size() > MAX_RESPONSE + 8192) throw new IllegalStateException("Réponse trop longue.");
        }
        byte[] bytes = raw.toByteArray();
        int split = -1;
        for (int index = 0; index + 3 < bytes.length; index++) {
            if (bytes[index] == '\r' && bytes[index + 1] == '\n' && bytes[index + 2] == '\r' && bytes[index + 3] == '\n') { split = index; break; }
        }
        if (split < 0) throw new IllegalStateException("Réponse incomplète.");
        String[] lines = new String(bytes, 0, split, StandardCharsets.ISO_8859_1).split("\r\n");
        String[] status = lines[0].split(" ");
        if (status.length < 2 || !status[0].startsWith("HTTP/1.")) throw new IllegalStateException("Réponse invalide.");
        boolean chunked = false;
        for (String line : lines) if (line.toLowerCase(Locale.ROOT).replace(" ", "").equals("transfer-encoding:chunked")) chunked = true;
        byte[] body = java.util.Arrays.copyOfRange(bytes, split + 4, bytes.length);
        if (chunked) body = dechunk(body);
        JSObject result = new JSObject();
        result.put("status", Integer.parseInt(status[1]));
        result.put("body", new String(body, 0, Math.min(body.length, MAX_RESPONSE), StandardCharsets.UTF_8));
        return result;
    }

    private static byte[] dechunk(byte[] data) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int cursor = 0;
        while (cursor < data.length) {
            int end = cursor;
            while (end + 1 < data.length && !(data[end] == '\r' && data[end + 1] == '\n')) end++;
            String size = new String(data, cursor, end - cursor, StandardCharsets.US_ASCII).split(";")[0].trim();
            int length = size.isEmpty() ? 0 : Integer.parseInt(size, 16);
            if (length <= 0 || end + 2 + length > data.length) break;
            out.write(data, end + 2, length);
            cursor = end + 2 + length + 2;
        }
        return out.toByteArray();
    }

    // Read only: the key already pinned for this exact origin, for an interface that did not record it itself.
    @PluginMethod
    public void pinned(PluginCall call) {
        URI uri = target(call.getString("origin", ""), false);
        JSObject result = new JSObject();
        String spki = uri == null ? null : NoyauPins.pinned(NoyauPins.origin(uri.getHost(), uri.getPort()));
        if (spki != null) result.put("spki", spki);
        call.resolve(result);
    }

    @PluginMethod
    public void probe(PluginCall call) {
        URI uri = target(call.getString("url", ""), false);
        if (uri == null) { call.reject("Adresse invalide."); return; }
        // Handshake only: no HTTP request is sent before the key is checked against the QR code.
        io.execute(() -> {
            try (SSLSocket socket = open(uri)) {
                JSObject result = new JSObject();
                result.put("spki", measure(socket, uri));
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Serveur injoignable.");
            }
        });
    }

    @PluginMethod
    public void pin(PluginCall call) {
        URI uri = target(call.getString("origin", ""), false);
        String spki = call.getString("spki");
        if (uri == null || !NoyauPins.store(NoyauPins.origin(uri.getHost(), uri.getPort()), spki)) {
            call.reject("Certificat non vérifié pendant cette connexion.");
            return;
        }
        call.resolve();
    }

    // Bonjour browse; NsdManager resolves one service at a time before Android 14, so resolutions are queued.
    @PluginMethod
    @SuppressWarnings("deprecation")
    public void browse(PluginCall call) {
        NsdManager nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
        if (nsd == null) { call.reject("Recherche sur le Wi-Fi indisponible."); return; }
        long timeout = Math.max(1000, Math.min(10_000, call.getInt("timeout", 4000)));
        Map<String, JSObject> found = new LinkedHashMap<>();
        ArrayDeque<NsdServiceInfo> queue = new ArrayDeque<>();
        boolean[] state = { false, false }; // finished, resolving
        Runnable[] next = new Runnable[1];
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            @Override public void onStartDiscoveryFailed(String type, int code) { main.post(() -> finish(call, state, found, "Recherche sur le Wi-Fi impossible.")); }
            @Override public void onStopDiscoveryFailed(String type, int code) {}
            @Override public void onDiscoveryStarted(String type) {}
            @Override public void onDiscoveryStopped(String type) {}
            @Override public void onServiceFound(NsdServiceInfo service) { main.post(() -> { queue.add(service); next[0].run(); }); }
            @Override public void onServiceLost(NsdServiceInfo service) {}
        };
        next[0] = () -> {
            if (state[0] || state[1] || queue.isEmpty()) return;
            state[1] = true;
            nsd.resolveService(queue.poll(), new NsdManager.ResolveListener() {
                @Override public void onResolveFailed(NsdServiceInfo service, int code) { main.post(() -> { state[1] = false; next[0].run(); }); }
                @Override public void onServiceResolved(NsdServiceInfo service) {
                    main.post(() -> {
                        state[1] = false;
                        if (service.getHost() instanceof Inet4Address) {
                            Map<String, byte[]> txt = service.getAttributes();
                            JSObject server = new JSObject();
                            server.put("name", text(txt, "name", service.getServiceName()));
                            server.put("id", text(txt, "id", ""));
                            server.put("host", service.getHost().getHostAddress());
                            server.put("port", service.getPort());
                            server.put("addresses", text(txt, "a", ""));
                            found.put(service.getServiceName(), server);
                        }
                        next[0].run();
                    });
                }
            });
        };
        try {
            nsd.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, listener);
        } catch (Exception error) {
            call.reject("Recherche sur le Wi-Fi impossible.");
            return;
        }
        main.postDelayed(() -> {
            try { nsd.stopServiceDiscovery(listener); } catch (Exception ignored) {}
            finish(call, state, found, null);
        }, timeout);
    }

    private static String text(Map<String, byte[]> txt, String key, String fallback) {
        byte[] value = txt == null ? null : txt.get(key);
        return value == null ? fallback : new String(value, StandardCharsets.UTF_8);
    }

    private static void finish(PluginCall call, boolean[] state, Map<String, JSObject> found, String failure) {
        if (state[0]) return;
        state[0] = true;
        if (failure != null) { call.reject(failure); return; }
        JSArray servers = new JSArray();
        for (JSObject server : found.values()) servers.put(server);
        JSObject result = new JSObject();
        result.put("servers", servers);
        call.resolve(result);
    }
}
