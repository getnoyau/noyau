// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Same JS name as the iOS plugin (src/native-live-widget.js): feeds the home-screen widget with the app's snapshot.
// Android has no Live Activity: stopLiveActivity only resolves.
@CapacitorPlugin(name = "NoyauLiveWidget")
public class NoyauLiveWidgetPlugin extends Plugin {
    @PluginMethod
    public void syncState(PluginCall call) {
        String snapshot = call.getString("snapshot", "");
        JSObject images = call.getObject("images");
        if (images != null) NoyauWidgetProvider.saveImages(getContext(), images);
        NoyauWidgetProvider.saveSnapshot(getContext(), snapshot == null ? "" : snapshot);
        JSObject result = new JSObject();
        result.put("live", false);
        result.put("widgetSynced", true);
        call.resolve(result);
    }

    @PluginMethod
    public void clearState(PluginCall call) {
        NoyauWidgetProvider.clearImages(getContext());
        NoyauWidgetProvider.saveSnapshot(getContext(), "");
        call.resolve();
    }

    @PluginMethod
    public void stopLiveActivity(PluginCall call) {
        JSObject result = new JSObject();
        result.put("stopped", true);
        call.resolve(result);
    }
}
