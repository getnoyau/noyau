// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

// Files shared to Noyau from the Android share sheet wait in the app's private storage until the founder picks an agent.
@CapacitorPlugin(name = "NoyauShare")
public class NoyauSharePlugin extends Plugin {
    private static final long MAX_FILE_BYTES = 500L * 1024 * 1024;
    private static final int MAX_FILES = 20;
    private static final int MAX_CHUNK = 4 * 1024 * 1024;
    private static final long KEEP_MS = 30L * 24 * 60 * 60 * 1000;
    private static final Pattern ID = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override public void load() {
        Intent intent = getActivity().getIntent();
        // Reopened from recents after the process died: Android replays the old share intent.
        if (intent != null && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) ingest(intent);
        worker.execute(this::prune);
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        ingest(intent);
    }

    private File root() { return new File(getContext().getFilesDir(), "shares"); }

    private void ingest(Intent intent) {
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        List<Uri> uris = streams(intent);
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject == null) subject = intent.getStringExtra(Intent.EXTRA_TITLE);
        getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        final String sharedSubject = subject;
        StringBuilder sharedText = new StringBuilder(text == null ? "" : text.toString());
        ClipData clip = intent.getClipData();
        if (clip != null) for (int index = 0; index < clip.getItemCount(); index++) {
            ClipData.Item item = clip.getItemAt(index);
            appendSharedText(sharedText, item.getText());
            Uri uri = item.getUri();
            if (uri != null && ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))) {
                appendSharedText(sharedText, uri.toString());
            }
        }
        worker.execute(() -> store(uris, sharedText.toString(), sharedSubject));
    }

    private static void appendSharedText(StringBuilder text, CharSequence extra) {
        if (extra == null || extra.length() == 0 || text.indexOf(extra.toString()) >= 0) return;
        if (text.length() > 0) text.append("\n\n");
        text.append(extra);
    }

    @SuppressWarnings("deprecation")
    private List<Uri> streams(Intent intent) {
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> list = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class) : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        } else {
            Uri uri = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class) : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) uris.add(uri);
        }
        ClipData clip = intent.getClipData();
        if (uris.isEmpty() && clip != null) for (int index = 0; index < clip.getItemCount(); index++) if (clip.getItemAt(index).getUri() != null) uris.add(clip.getItemAt(index).getUri());
        List<Uri> safe = new ArrayList<>();
        String own = getContext().getPackageName() + ".fileprovider";
        // Only content:// from other apps: a file:// URI or our own provider could point at Noyau's private data.
        for (Uri uri : uris) if (ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) && !own.equals(uri.getAuthority())) safe.add(uri);
        return safe;
    }

    private void store(List<Uri> uris, String text, String subject) {
        String id = UUID.randomUUID().toString().replace("-", "");
        File dir = new File(root(), id);
        try {
            if (!dir.mkdirs()) return;
            JSONArray files = new JSONArray();
            ContentResolver resolver = getContext().getContentResolver();
            for (int index = 0; index < uris.size(); index++) {
                Uri uri = uris.get(index);
                String fileId = "f" + (index + 1);
                JSONObject entry = new JSONObject().put("id", fileId);
                String name = null; long size = -1;
                try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst()) {
                        int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME), sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                        if (nameIndex >= 0) name = cursor.getString(nameIndex);
                        if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex);
                    }
                } catch (Exception ignored) { /* metadata is optional */ }
                entry.put("name", name == null ? "" : name).put("type", resolver.getType(uri) == null ? "" : resolver.getType(uri));
                // Past 20 files the entry is listed (the sheet says how many were skipped) but not copied.
                if (index < MAX_FILES && size <= MAX_FILE_BYTES) {
                    long copied = copy(resolver, uri, new File(dir, fileId));
                    if (copied < 0) entry.put("tooLarge", true); else size = copied;
                } else if (size > MAX_FILE_BYTES) entry.put("tooLarge", true);
                if (size >= 0) entry.put("size", size);
                files.put(entry);
            }
            JSONObject manifest = new JSONObject().put("id", id).put("createdAt", System.currentTimeMillis()).put("subject", subject == null ? "" : subject)
                .put("text", text).put("files", files);
            if (files.length() == 0 && text.trim().isEmpty()) { delete(dir); return; }
            try (OutputStream output = new FileOutputStream(new File(dir, "manifest.json"))) { output.write(manifest.toString().getBytes(StandardCharsets.UTF_8)); }
            JSObject event = new JSObject(); event.put("id", id);
            notifyListeners("shareReceived", event, true);
        } catch (Exception error) { delete(dir); }
    }

    // Returns the byte count, or -1 when the stream goes past the limit (the partial copy is removed).
    private long copy(ContentResolver resolver, Uri uri, File target) throws Exception {
        long total = 0;
        try (InputStream input = resolver.openInputStream(uri); OutputStream output = new FileOutputStream(target)) {
            if (input == null) throw new IllegalStateException("unreadable");
            byte[] buffer = new byte[64 * 1024];
            for (int read; (read = input.read(buffer)) != -1; ) {
                total += read;
                if (total > MAX_FILE_BYTES) { output.close(); target.delete(); return -1; }
                output.write(buffer, 0, read);
            }
        }
        return total;
    }

    @PluginMethod public void getPending(PluginCall call) {
        worker.execute(() -> {
            JSArray shares = new JSArray();
            File[] dirs = root().listFiles();
            if (dirs != null) for (File dir : dirs) {
                File manifest = new File(dir, "manifest.json");
                if (!manifest.isFile()) continue;
                try { shares.put(new JSONObject(readText(manifest))); } catch (Exception ignored) { /* skip a broken share */ }
            }
            JSObject result = new JSObject(); result.put("shares", shares);
            call.resolve(result);
        });
    }

    @PluginMethod public void readChunk(PluginCall call) {
        String shareId = call.getString("shareId", ""), fileId = call.getString("fileId", "");
        long offset = Math.max(0, call.getLong("offset", 0L));
        int length = Math.min(MAX_CHUNK, Math.max(1, call.getInt("length", MAX_CHUNK)));
        if (!ID.matcher(shareId).matches() || !ID.matcher(fileId).matches()) { call.reject("Invalid share file.", "INVALID"); return; }
        worker.execute(() -> {
            File file = new File(new File(root(), shareId), fileId);
            try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
                long size = input.length();
                byte[] buffer = new byte[(int) Math.max(0, Math.min(length, size - offset))];
                input.seek(Math.min(offset, size));
                input.readFully(buffer);
                JSObject result = new JSObject();
                result.put("data", Base64.encodeToString(buffer, Base64.NO_WRAP));
                result.put("eof", offset + buffer.length >= size);
                call.resolve(result);
            } catch (Exception error) { call.reject("Shared file is no longer available.", "MISSING"); }
        });
    }

    @PluginMethod public void clear(PluginCall call) {
        String shareId = call.getString("shareId", "");
        if (!ID.matcher(shareId).matches()) { call.reject("Invalid share.", "INVALID"); return; }
        worker.execute(() -> { delete(new File(root(), shareId)); call.resolve(); });
    }

    private void prune() {
        File[] dirs = root().listFiles();
        long now = System.currentTimeMillis();
        if (dirs != null) for (File dir : dirs) if (now - dir.lastModified() > KEEP_MS || !new File(dir, "manifest.json").isFile() && now - dir.lastModified() > 60L * 60 * 1000) delete(dir);
    }

    // java.nio.file needs API 26; minSdk is 23.
    private static String readText(File file) throws Exception {
        try (InputStream input = new FileInputStream(file); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int read; (read = input.read(buffer)) != -1; ) output.write(buffer, 0, read);
            return output.toString("UTF-8");
        }
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        file.delete();
    }
}
