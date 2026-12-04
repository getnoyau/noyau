// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Per-origin certificate pins for servers paired over the Wi-Fi (docs/audits/wifi-pairing.md).
// A pin is the base64 SHA-256 of the leaf certificate's DER SubjectPublicKeyInfo, as the server computes it.
public final class NoyauPins {
    private static final String STORE = "noyau_pins_v1";
    private static final Pattern PRIVATE_V4 = Pattern.compile("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$");
    private static final Map<String, String> observed = new HashMap<>();
    private static SharedPreferences preferences;

    private NoyauPins() {}

    static synchronized void init(Context context) {
        if (preferences == null) preferences = context.getApplicationContext().getSharedPreferences(STORE, Context.MODE_PRIVATE);
    }

    static String origin(String host, int port) {
        return "https://" + host.toLowerCase(java.util.Locale.ROOT) + ":" + port;
    }

    static boolean isPrivateLan(String host) {
        Matcher match = PRIVATE_V4.matcher(host == null ? "" : host);
        if (!match.matches()) return false;
        int[] parts = new int[4];
        for (int index = 0; index < 4; index++) {
            parts[index] = Integer.parseInt(match.group(index + 1));
            if (parts[index] > 255) return false;
        }
        return parts[0] == 10 || (parts[0] == 192 && parts[1] == 168) || (parts[0] == 172 && parts[1] >= 16 && parts[1] <= 31);
    }

    static synchronized String pinned(String origin) {
        return preferences == null ? null : preferences.getString(origin, null);
    }

    static synchronized void observe(String origin, String spki) {
        observed.put(origin, spki);
    }

    // Only a key this app measured itself on that origin during this run can become a pin.
    static synchronized boolean store(String origin, String spki) {
        if (preferences == null || spki == null || !spki.equals(observed.get(origin))) return false;
        return preferences.edit().putString(origin, spki).commit();
    }

    static String measure(Certificate certificate) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(certificate.getPublicKey().getEncoded());
            return Base64.encodeToString(digest, Base64.NO_WRAP);
        } catch (Exception error) {
            return null;
        }
    }
}
