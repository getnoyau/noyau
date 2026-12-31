// SPDX-License-Identifier: AGPL-3.0-only
// Only what NoyauPins needs: enough to run it on a plain JVM.
package android.content;

public abstract class Context {
    public static final int MODE_PRIVATE = 0;
    public abstract Context getApplicationContext();
    public abstract SharedPreferences getSharedPreferences(String name, int mode);
}
