// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import okhttp3.Request;
import okhttp3.WebSocket;
import okio.ByteString;

// Usage: Harness <wss url> [pinned origin] [pin]. Prints what the socket reports, one line per event.
public final class Harness {
    private static final class Store extends Context implements SharedPreferences, SharedPreferences.Editor {
        private final Map<String, String> values = new HashMap<>();
        @Override public Context getApplicationContext() { return this; }
        @Override public SharedPreferences getSharedPreferences(String name, int mode) { return this; }
        @Override public String getString(String key, String fallback) { return values.getOrDefault(key, fallback); }
        @Override public Editor edit() { return this; }
        @Override public Editor putString(String key, String value) { values.put(key, value); return this; }
        @Override public boolean commit() { return true; }
    }

    // The failure arrives before newWebSocket returns: the worst case of a failure faster than the caller.
    private static void fastFailure(String url) {
        NoyauWebSocket sockets = new NoyauWebSocket((request, listener) -> {
            WebSocket socket = new WebSocket() {
                @Override public Request request() { return request; }
                @Override public long queueSize() { return 0; }
                @Override public boolean send(String text) { return false; }
                @Override public boolean send(ByteString bytes) { return false; }
                @Override public boolean close(int code, String reason) { return true; }
                @Override public void cancel() {}
            };
            listener.onFailure(socket, new IOException("refused at once"), null);
            return socket;
        }, new NoyauWebSocket.Events() {
            @Override public void open(String id) {}
            @Override public void message(String id, String text) {}
            @Override public void close(String id) { System.out.println("close"); }
        });
        for (int attempt = 0; attempt < 2; attempt++) System.out.println(sockets.connect("a", url) ? "accepted" : "refused");
    }

    public static void main(String[] args) throws Exception {
        NoyauPins.init(new Store());
        if (args.length > 2) {
            NoyauPins.observe(args[1], args[2]);
            if (!NoyauPins.store(args[1], args[2])) throw new IllegalStateException("pin not stored");
        }
        if ("fast-failure".equals(System.getProperty("mode"))) {
            fastFailure(args[0]);
            return;
        }
        CountDownLatch done = new CountDownLatch(1);
        NoyauWebSocket[] sockets = new NoyauWebSocket[1];
        sockets[0] = new NoyauWebSocket(NoyauPinnedTrust.create(), new NoyauWebSocket.Events() {
            private int received;
            @Override public void open(String id) {
                System.out.println("open");
                sockets[0].send(id, "hello");
                sockets[0].send(id, new byte[] { 0, -1, 16 });
            }
            @Override public void message(String id, String text) {
                System.out.println("message " + text);
                if (++received == 2) sockets[0].close(id);
                if (received == 2) done.countDown();
            }
            @Override public void close(String id) { System.out.println("close"); done.countDown(); }
        });
        if (!sockets[0].connect("a", args[0])) { System.out.println("refused"); System.exit(0); }
        if (!done.await(15, TimeUnit.SECONDS)) System.out.println("timeout");
        System.exit(0);
    }
}
