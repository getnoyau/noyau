// SPDX-License-Identifier: AGPL-3.0-only
package android.content;

public interface SharedPreferences {
    String getString(String key, String fallback);
    Editor edit();

    interface Editor {
        Editor putString(String key, String value);
        boolean commit();
    }
}
