// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.regex.Pattern;

// Check of a downloaded UI before it is loaded (shared/native-ui.js, uiSignatureFile): the server's ECDSA P-256
// signature over the file list, by the key the bundled UI pinned, then every listed file's size and sha256.
// Plain Java (no Android API), so the same code runs in the app and in the repository's tests.
final class LiveUiSignature {
    static final String FILE = ".noyau-ui-signature";
    private static final String HEADER = "noyau-ui-signature-v1\n";
    private static final Pattern SEGMENT = Pattern.compile("^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$");
    private static final int MAX_SIGNED_BYTES = 2 * 1024 * 1024;

    private LiveUiSignature() {}

    static PublicKey publicKey(byte[] spki) {
        try {
            return KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(spki));
        } catch (Exception error) {
            return null;
        }
    }

    static boolean validPath(String path) {
        if (path.isEmpty() || path.length() > 240 || path.startsWith("/")) return false;
        for (String part : path.split("/", -1)) {
            if (part.equals(".") || part.equals("..") || !SEGMENT.matcher(part).matches()) return false;
        }
        return true;
    }

    static boolean verify(File folder, byte[] pinnedSpki) {
        if (folder == null || pinnedSpki == null || pinnedSpki.length == 0) return false;
        try {
            PublicKey key = publicKey(pinnedSpki);
            if (key == null) return false;
            byte[] content = read(new File(folder, FILE), MAX_SIGNED_BYTES);
            if (content == null) return false;
            int newline = indexOf(content, (byte) '\n', 0);
            if (newline <= 0) return false;
            byte[] der = hex(new String(content, 0, newline, StandardCharsets.US_ASCII));
            if (der == null) return false;
            int start = newline + 1;
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(key);
            verifier.update(content, start, content.length - start);
            if (!verifier.verify(der)) return false;
            String payload = new String(content, start, content.length - start, StandardCharsets.UTF_8);
            if (!payload.startsWith(HEADER)) return false;
            String body = payload.substring(HEADER.length());
            if (body.isEmpty() || !body.endsWith("\n")) return false;
            File root = folder.getCanonicalFile();
            boolean index = false;
            for (String line : body.substring(0, body.length() - 1).split("\n", -1)) {
                String[] fields = line.split("\0", -1);
                if (fields.length != 3 || !validPath(fields[0]) || !fields[1].matches("^[a-f0-9]{64}$") || !fields[2].matches("^[0-9]{1,9}$")) return false;
                File file = new File(root, fields[0]).getCanonicalFile();
                if (!file.getPath().startsWith(root.getPath() + File.separator) || !file.isFile() || file.length() != Long.parseLong(fields[2])) return false;
                if (!fields[1].equals(sha256(file))) return false;
                if (fields[0].equals("index.html")) index = true;
            }
            return index;
        } catch (Exception error) {
            return false;
        }
    }

    private static int indexOf(byte[] data, byte value, int from) {
        for (int index = from; index < data.length; index++) if (data[index] == value) return index;
        return -1;
    }

    private static byte[] read(File file, int max) throws IOException {
        if (!file.isFile() || file.length() > max) return null;
        try (InputStream input = new FileInputStream(file)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int count = input.read(buffer); count >= 0; count = input.read(buffer)) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            for (int count = input.read(buffer); count >= 0; count = input.read(buffer)) digest.update(buffer, 0, count);
        }
        StringBuilder text = new StringBuilder();
        for (byte value : digest.digest()) text.append(String.format("%02x", value & 0xff));
        return text.toString();
    }

    private static byte[] hex(String text) {
        if (text.isEmpty() || text.length() % 2 != 0 || text.length() > 400 || !text.matches("^[a-f0-9]+$")) return null;
        byte[] bytes = new byte[text.length() / 2];
        for (int index = 0; index < bytes.length; index++) bytes[index] = (byte) Integer.parseInt(text.substring(index * 2, index * 2 + 2), 16);
        return bytes;
    }
}
