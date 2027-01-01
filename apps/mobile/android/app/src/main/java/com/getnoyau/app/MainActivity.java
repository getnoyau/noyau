// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        NoyauPins.init(this);
        NoyauPinnedTrust.installNames();
        NoyauLiveUiPlugin.dropBrokenPersistedUi(this);
        registerPlugin(BiometricVaultPlugin.class);
        registerPlugin(NoyauSecureStorePlugin.class);
        registerPlugin(AndroidInstallerPlugin.class);
        registerPlugin(WireGuardLauncherPlugin.class);
        registerPlugin(NoyauBillingPlugin.class);
        registerPlugin(NoyauSharePlugin.class);
        registerPlugin(NoyauPairingPlugin.class);
        registerPlugin(NoyauSocketPlugin.class);
        registerPlugin(NoyauLiveUiPlugin.class);
        registerPlugin(NoyauLiveWidgetPlugin.class);
        super.onCreate(state);
        if (getBridge() != null) FrameGuard.install(getBridge());
        if (getBridge() != null) getBridge().setWebViewClient(new NoyauWebViewClient(getBridge()));
    }
}
