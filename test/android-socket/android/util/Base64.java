// SPDX-License-Identifier: AGPL-3.0-only
package android.util;

public final class Base64 {
    public static final int NO_WRAP = 2;
    public static String encodeToString(byte[] data, int flags) { return java.util.Base64.getEncoder().encodeToString(data); }
}
