// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "WireGuardLauncher")
public class WireGuardLauncherPlugin extends Plugin {
    @PluginMethod public void open(PluginCall call) {
        Intent intent = getContext().getPackageManager().getLaunchIntentForPackage("com.wireguard.android");
        if (intent == null) { call.reject("WireGuard est introuvable sur cet appareil.", "NOT_INSTALLED"); return; }
        try { getActivity().startActivity(intent); call.resolve(); }
        catch (Exception error) { call.reject("Ouverture de WireGuard impossible.", error); }
    }
}
