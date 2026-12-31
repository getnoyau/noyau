// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Same contract as NoyauSocketPlugin on iOS (apps/web/src/native-socket.js), plus binary sends for the microphone.
@CapacitorPlugin(name = "NoyauSocket")
public class NoyauSocketPlugin extends Plugin implements NoyauWebSocket.Events {
    private NoyauWebSocket sockets;

    @Override
    public void load() {
        NoyauPins.init(getContext());
        try { sockets = new NoyauWebSocket(NoyauPinnedTrust.create(), this); } catch (Exception error) { sockets = null; }
    }

    @PluginMethod
    public void connect(PluginCall call) {
        if (sockets == null || !sockets.connect(call.getString("id"), call.getString("url"))) { call.reject("Connexion terminal invalide."); return; }
        call.resolve();
    }

    @PluginMethod
    public void send(PluginCall call) {
        String id = call.getString("id");
        String data = call.getString("data");
        if (sockets == null || id == null || data == null) { call.reject("Message invalide."); return; }
        boolean sent;
        try {
            sent = call.getBoolean("binary", false) ? sockets.send(id, Base64.decode(data, Base64.DEFAULT)) : sockets.send(id, data);
        } catch (IllegalArgumentException error) { call.reject("Message invalide."); return; }
        if (sent) call.resolve(); else call.reject("Terminal déconnecté.");
    }

    @PluginMethod
    public void close(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("Connexion invalide."); return; }
        if (sockets != null) sockets.close(id);
        call.resolve();
    }

    @Override public void open(String id) { emit(id, "open", null); }
    @Override public void message(String id, String text) { emit(id, "message", text); }
    @Override public void close(String id) { emit(id, "close", null); }

    private void emit(String id, String type, String data) {
        JSObject event = new JSObject();
        event.put("id", id);
        event.put("type", type);
        if (data != null) event.put("data", data);
        notifyListeners("socketEvent", event);
    }

    @Override
    protected void handleOnDestroy() {
        if (sockets != null) sockets.closeAll();
    }
}
