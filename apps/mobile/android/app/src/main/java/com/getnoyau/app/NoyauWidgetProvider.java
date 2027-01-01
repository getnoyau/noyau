// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.util.Base64;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.io.File;
import java.io.FileOutputStream;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

// Home-screen widget: small, medium (agents / tasks / quotas tabs) and large layouts chosen from the widget's size.
// It only reads the JSON snapshot the app writes (src/widget-snapshot.js): names, states, quotas, task titles; never a token or server address.
public class NoyauWidgetProvider extends AppWidgetProvider {
    static final String PREFS = "noyau_widget";
    static final String KEY_SNAPSHOT = "snapshot";
    static final String KEY_TAB = "tab";
    static final String ACTION_TAB = "com.getnoyau.app.widget.TAB";
    static final String EXTRA_TAB = "tab";
    static final String ACTION_STALE = "com.getnoyau.app.widget.STALE";
    // The app rewrites the snapshot every 5 minutes while it runs.
    static final long STALE_MS = 10 * 60 * 1000L;
    private static final int BLUE = 0xFF5AB3FF;
    private static final int ORANGE = 0xFFFFAB4A;
    private static final int RED = 0xFFFF453A;
    private static final int GREY = 0xFF9AA39E;
    // The ring around a project, as in the widget mockup: readable on both backgrounds.
    private static final int[] PROJECT_COLORS = {0xFF3959C9, 0xFFA8485F, 0xFF25786A, 0xFF7A55B8, 0xFF9A6B2F, 0xFF2A7EA2, 0xFFB2499C, 0xFFB03C2E, 0xFF5C6B80, 0xFF6F7322};

    static void saveSnapshot(Context context, String snapshot) {
        prefs(context).edit().putString(KEY_SNAPSHOT, snapshot).apply();
        updateAll(context);
    }

    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NoyauWidgetProvider.class));
        for (int id : ids) render(context, manager, id);
        if (ids.length > 0) redrawWhenStale(context);
    }

    // RemoteViews cannot change by themselves: one more drawing when the snapshot turns old, so no timer runs on it.
    private static void redrawWhenStale(Context context) {
        JSONObject snapshot = read(context);
        if (snapshot == null) return;
        long due = snapshot.optLong("updatedAt", 0) + STALE_MS + 1000;
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null || due <= System.currentTimeMillis()) return;
        Intent intent = new Intent(context, NoyauWidgetProvider.class).setAction(ACTION_STALE);
        alarms.set(AlarmManager.RTC, due, PendingIntent.getBroadcast(context, 99, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    }

    private static JSONObject read(Context context) {
        try {
            String raw = prefs(context).getString(KEY_SNAPSHOT, "");
            return raw == null || raw.isEmpty() ? null : new JSONObject(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static boolean stale(JSONObject snapshot) {
        long updatedAt = snapshot.optLong("updatedAt", 0);
        return updatedAt > 0 && System.currentTimeMillis() - updatedAt > STALE_MS;
    }

    // ---- project images

    private static File imagesFolder(Context context) {
        return new File(context.getFilesDir(), "project-images");
    }

    private static String imageName(String projectId) {
        String safe = projectId.replaceAll("[^A-Za-z0-9_-]", "_");
        return safe.substring(0, Math.min(80, safe.length())) + ".img";
    }

    // One small image per project an agent works in, replaced as a whole so a removed logo disappears.
    static void saveImages(Context context, JSONObject images) {
        File folder = imagesFolder(context);
        if (!folder.isDirectory() && !folder.mkdirs()) return;
        Set<String> kept = new HashSet<>();
        Iterator<String> ids = images.keys();
        while (ids.hasNext() && kept.size() < 8) {
            String id = ids.next();
            String url = images.optString(id);
            int comma = url.indexOf(',');
            if (!url.startsWith("data:image/") || comma < 0 || url.length() > 200_000) continue;
            try (FileOutputStream out = new FileOutputStream(new File(folder, imageName(id)))) {
                out.write(Base64.decode(url.substring(comma + 1), Base64.DEFAULT));
                kept.add(imageName(id));
            } catch (Exception ignored) {
                // The initial stands in for a logo that cannot be read.
            }
        }
        File[] files = folder.listFiles();
        if (files != null) for (File file : files) if (!kept.contains(file.getName())) file.delete();
    }

    static void clearImages(Context context) {
        saveImages(context, new JSONObject());
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) render(context, manager, id);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        render(context, manager, id);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_STALE.equals(intent.getAction())) {
            updateAll(context);
            return;
        }
        if (ACTION_TAB.equals(intent.getAction())) {
            String tab = intent.getStringExtra(EXTRA_TAB);
            prefs(context).edit().putString(KEY_TAB, tab == null ? "agents" : tab).apply();
            updateAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    static void render(Context context, AppWidgetManager manager, int id) {
        JSONObject snapshot = read(context);        String tab = prefs(context).getString(KEY_TAB, "agents");
        RemoteViews small = small(context, snapshot);
        RemoteViews medium = medium(context, snapshot, tab, id);
        RemoteViews large = large(context, snapshot);
        RemoteViews views;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Map<SizeF, RemoteViews> sizes = new HashMap<>();
            sizes.put(new SizeF(110f, 110f), small);
            sizes.put(new SizeF(250f, 110f), medium);
            sizes.put(new SizeF(250f, 260f), large);
            views = new RemoteViews(sizes);
        } else {
            Bundle options = manager.getAppWidgetOptions(id);
            int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 110);
            int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110);
            views = width >= 250 && height >= 260 ? large : width >= 250 ? medium : small;
        }
        manager.updateAppWidget(id, views);
    }

    // ---- agent details

    // What the agent is on: its linked task, else the tool it runs (titles only, never message content).
    static String doing(JSONObject agent) {
        String task = agent.optString("task");
        return !task.isEmpty() ? task : agent.optString("tool");
    }

    // Its line of text. Old content never asks for an answer: it may have been given since.
    static String line(JSONObject snapshot, JSONObject agent, boolean stale) {
        String state = agent.optString("state");
        String doing = doing(agent);
        if (stale && "waiting".equals(state)) return doing.isEmpty() ? agent.optString("project") : doing;
        if ("working".equals(state)) return doing.isEmpty() ? join(agent.optString("project"), stateLabel(snapshot, state)) : doing;
        return stateLabel(snapshot, state);
    }

    private static String asOf(Context context, JSONObject snapshot) {
        String time = DateFormat.getTimeFormat(context).format(new Date(snapshot.optLong("updatedAt")));
        return label(snapshot, "asOf", "as of {0}").replace("{0}", time);
    }

    private static String face(JSONObject agent) {
        String project = agent.optString("project");
        return project.isEmpty() ? agent.optString("name") : project;
    }

    private static int stateColor(Context context, String state) {
        switch (state) {
            case "working": return context.getColor(R.color.noyau_widget_accent);
            case "waiting": return context.getColor(R.color.noyau_orange);
            case "done": return BLUE;
            case "limited": return RED;
            default: return GREY;
        }
    }

    // One colour per project on screen: its own from a stable hash, the next free one when an earlier project holds it.
    static int projectColor(JSONArray agents, String name) {
        Map<String, Integer> taken = new HashMap<>();
        for (int i = 0; agents != null && i <= agents.length(); i++) {
            JSONObject agent = i < agents.length() ? agents.optJSONObject(i) : null;
            String face = agent != null ? face(agent) : name;
            if (taken.containsKey(face)) continue;
            int index = Math.floorMod(face.hashCode(), PROJECT_COLORS.length);
            for (int tries = 0; taken.containsValue(index) && tries < PROJECT_COLORS.length; tries++) index = (index + 1) % PROJECT_COLORS.length;
            taken.put(face, index);
        }
        Integer index = taken.get(name);
        return PROJECT_COLORS[index == null ? 0 : index];
    }

    // The project's logo, else a coloured disc with its initial, inside a ring that says the agent's state.
    private static Bitmap avatar(Context context, JSONArray agents, JSONObject agent, int ring, int sizeDp) {
        float density = context.getResources().getDisplayMetrics().density;
        int size = Math.round(sizeDp * density);
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        float stroke = (sizeDp >= 38 ? 2.5f : 2f) * density;
        float inner = size / 2f - stroke - (sizeDp >= 38 ? 3f : 2f) * density;
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(stroke);
        paint.setColor(ring);
        canvas.drawCircle(size / 2f, size / 2f, (size - stroke) / 2f, paint);
        paint.setStyle(Paint.Style.FILL);
        String projectId = agent.optString("projectId");
        Bitmap logo = projectId.isEmpty() ? null : BitmapFactory.decodeFile(new File(imagesFolder(context), imageName(projectId)).getPath());
        if (logo != null) {
            Path circle = new Path();
            circle.addCircle(size / 2f, size / 2f, inner, Path.Direction.CW);
            canvas.save();
            canvas.clipPath(circle);
            canvas.drawBitmap(logo, null, new RectF(size / 2f - inner, size / 2f - inner, size / 2f + inner, size / 2f + inner), new Paint(Paint.FILTER_BITMAP_FLAG));
            canvas.restore();
        } else {
            String face = face(agent).trim();
            paint.setColor(projectColor(agents, face(agent)));
            canvas.drawCircle(size / 2f, size / 2f, inner, paint);
            paint.setColor(0xFFFFFFFF);
            paint.setTextSize(size * 0.37f);
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTypeface(Typeface.DEFAULT_BOLD);
            String initial = face.isEmpty() ? "" : face.substring(0, face.offsetByCodePoints(0, 1)).toUpperCase();
            canvas.drawText(initial, size / 2f, size / 2f - (paint.ascent() + paint.descent()) / 2f, paint);
        }
        return bitmap;
    }

    // The running time while the agent works or waits; else, or once old, the note beside it (or nothing).
    private static void time(RemoteViews views, int chronometer, int noteView, JSONObject agent, boolean running, String note, int color) {
        long since = agent.optLong("since", 0);
        boolean counts = running && note == null && since > 0;
        views.setViewVisibility(chronometer, counts ? View.VISIBLE : View.GONE);
        if (counts) {
            views.setChronometer(chronometer, SystemClock.elapsedRealtime() - Math.max(0, System.currentTimeMillis() - since), null, true);
            views.setTextColor(chronometer, color);
        }
        views.setViewVisibility(noteView, note != null ? View.VISIBLE : View.GONE);
        if (note != null) {
            views.setTextViewText(noteView, note);
            views.setTextColor(noteView, color);
        }
    }

    // The square of the mockup, shared by the small and medium widgets.
    private static String square(Context context, RemoteViews views, JSONObject snapshot) {
        JSONArray agents = snapshot == null ? null : snapshot.optJSONArray("agents");
        JSONObject top = agents == null ? null : agents.optJSONObject(0);
        if (top == null) {
            for (int view : new int[] {R.id.top_avatar, R.id.top_name, R.id.top_detail}) views.setViewVisibility(view, View.GONE);
            views.setViewVisibility(R.id.empty, View.VISIBLE);
            if (snapshot != null) views.setTextViewText(R.id.empty, label(snapshot, "noAgents", ""));
            return "noyau://home";
        }
        boolean stale = stale(snapshot);
        String state = top.optString("state");
        boolean waiting = "waiting".equals(state);
        int ring = stale ? context.getColor(R.color.noyau_widget_muted) : stateColor(context, state);
        views.setImageViewBitmap(R.id.top_avatar, avatar(context, agents, top, ring, 42));
        views.setInt(R.id.orbit, "setColorFilter", stale ? context.getColor(R.color.noyau_widget_muted) : context.getColor(waiting ? R.color.noyau_orange : R.color.noyau_widget_accent));
        views.setTextViewText(R.id.top_name, top.optString("name"));
        views.setTextViewText(R.id.top_detail, line(snapshot, top, stale));
        String note = stale ? asOf(context, snapshot) : waiting ? label(snapshot, "reply", "Reply") : null;
        time(views, R.id.top_time, R.id.top_note, top, waiting || "working".equals(state), note, ring);
        return "noyau://agent/" + Uri.encode(top.optString("id"));
    }

    private static void agentRow(Context context, RemoteViews views, JSONObject snapshot, int index, int[] row, int sizeDp, int requestCode) {
        JSONArray agents = snapshot.optJSONArray("agents");
        JSONObject agent = agents == null ? null : agents.optJSONObject(index);
        if (agent == null) return;
        boolean stale = stale(snapshot);
        boolean lead = sizeDp >= 38;
        String state = agent.optString("state");
        boolean waiting = "waiting".equals(state);
        int muted = context.getColor(R.color.noyau_widget_muted);
        int ring = stale ? muted : stateColor(context, state);
        views.setViewVisibility(row[0], View.VISIBLE);
        views.setImageViewBitmap(row[1], avatar(context, agents, agent, ring, sizeDp));
        views.setTextViewText(row[2], agent.optString("name"));
        views.setTextViewText(row[3], line(snapshot, agent, stale));
        views.setTextColor(row[3], waiting && !stale && !lead ? ring : muted);
        String note = !lead ? null : stale ? asOf(context, snapshot) : waiting ? label(snapshot, "reply", "Reply") : null;
        boolean running = !stale && ("working".equals(state) || (waiting && lead));
        time(views, row[4], row[5], agent, running, note, lead ? ring : muted);
        views.setOnClickPendingIntent(row[0], link(context, "noyau://agent/" + Uri.encode(agent.optString("id")), requestCode));
    }

    // ---- layouts

    private static RemoteViews small(Context context, JSONObject snapshot) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_small);
        views.setOnClickPendingIntent(R.id.widget_root, link(context, square(context, views, snapshot), 1));
        return views;
    }

    private static RemoteViews medium(Context context, JSONObject snapshot, String tab, int widgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_medium);
        views.setOnClickPendingIntent(R.id.widget_root, link(context, "noyau://home", 2));
        int[] rows = {R.id.r0, R.id.r1, R.id.r2};
        int[] dots = {R.id.r0_dot, R.id.r1_dot, R.id.r2_dot};
        int[] titles = {R.id.r0_title, R.id.r1_title, R.id.r2_title};
        int[] metas = {R.id.r0_meta, R.id.r1_meta, R.id.r2_meta};
        String[] tabs = {"agents", "tasks", "quotas"};
        int[] tabIds = {R.id.tab_agents, R.id.tab_tasks, R.id.tab_quotas};
        String current = "tasks".equals(tab) || "quotas".equals(tab) ? tab : "agents";
        for (int i = 0; i < tabs.length; i++) {
            boolean selected = tabs[i].equals(current);
            views.setInt(tabIds[i], "setBackgroundResource", selected ? R.drawable.widget_chip_selected : R.drawable.widget_chip);
            views.setTextColor(tabIds[i], selected ? 0xFF0A0D0C : context.getColor(R.color.noyau_widget_muted));
            Intent intent = new Intent(context, NoyauWidgetProvider.class).setAction(ACTION_TAB).putExtra(EXTRA_TAB, tabs[i]);
            views.setOnClickPendingIntent(tabIds[i], PendingIntent.getBroadcast(context, 100 + i, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        square(context, views, snapshot);
        if (snapshot == null) {
            for (int row : rows) views.setViewVisibility(row, View.GONE);
            return views;
        }
        int shown = 0;
        if ("tasks".equals(current)) {
            JSONArray tasks = snapshot.optJSONArray("tasks");
            for (int i = 0; tasks != null && i < Math.min(3, tasks.length()); i++, shown++) {
                JSONObject task = tasks.optJSONObject(i);
                if (task == null) continue;
                fillRow(views, rows[i], dots[i], titles[i], metas[i], task.optString("title"), task.optBoolean("overdue") ? label(snapshot, "overdue", "") : "", "high".equals(task.optString("priority")) ? ORANGE : GREY);
                views.setOnClickPendingIntent(rows[i], link(context, "noyau://todo/" + Uri.encode(task.optString("id")), 20 + i));
            }
            if (shown == 0) showEmpty(views, R.id.list_empty, label(snapshot, "noTasks", ""));
        } else if ("quotas".equals(current)) {
            JSONArray quotas = snapshot.optJSONArray("quotas");
            for (int i = 0; quotas != null && i < Math.min(3, quotas.length()); i++, shown++) {
                JSONObject quota = quotas.optJSONObject(i);
                if (quota == null) continue;
                int percent = quota.optInt("percent");
                fillRow(views, rows[i], dots[i], titles[i], metas[i], quota.optString("name"), percent + "%", quotaColor(percent));
                views.setOnClickPendingIntent(rows[i], link(context, "noyau://quotas", 20 + i));
            }
            if (shown == 0) showEmpty(views, R.id.list_empty, "—");
        } else {
            // The first agent already fills the square beside this list.
            int[] subs = {R.id.r0_sub, R.id.r1_sub, R.id.r2_sub};
            int[] times = {R.id.r0_time, R.id.r1_time, R.id.r2_time};
            for (int i = 0; i < rows.length; i++) agentRow(context, views, snapshot, i + 1, new int[] {rows[i], dots[i], titles[i], subs[i], times[i], metas[i]}, 24, 20 + i);
        }
        return views;
    }

    private static RemoteViews large(Context context, JSONObject snapshot) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_large);
        views.setOnClickPendingIntent(R.id.widget_root, link(context, "noyau://home", 3));
        views.setOnClickPendingIntent(R.id.sc_message, link(context, "noyau://message", 40));
        views.setOnClickPendingIntent(R.id.sc_dictate, link(context, "noyau://dictate", 41));
        views.setOnClickPendingIntent(R.id.sc_new, link(context, "noyau://new", 42));
        if (snapshot == null) {
            views.setViewVisibility(R.id.empty, View.VISIBLE);
            views.setViewVisibility(R.id.section_agents, View.GONE);
            views.setViewVisibility(R.id.section_tasks, View.GONE);
            return views;
        }
        agentRow(context, views, snapshot, 0, new int[] {R.id.a0, R.id.a0_dot, R.id.a0_title, R.id.a0_sub, R.id.a0_time, R.id.a0_meta}, 40, 50);
        agentRow(context, views, snapshot, 1, new int[] {R.id.a1, R.id.a1_dot, R.id.a1_title, R.id.a1_sub, R.id.a1_time, R.id.a1_meta}, 26, 51);
        agentRow(context, views, snapshot, 2, new int[] {R.id.a2, R.id.a2_dot, R.id.a2_title, R.id.a2_sub, R.id.a2_time, R.id.a2_meta}, 26, 52);
        quotas(views, snapshot, new int[][] {{R.id.q0, R.id.q0_name, R.id.q0_percent, R.id.q0_bar}, {R.id.q1, R.id.q1_name, R.id.q1_percent, R.id.q1_bar}, {R.id.q2, R.id.q2_name, R.id.q2_percent, R.id.q2_bar}});
        int[][] taskRows = {{R.id.t0, R.id.t0_dot, R.id.t0_title, R.id.t0_meta}, {R.id.t1, R.id.t1_dot, R.id.t1_title, R.id.t1_meta}, {R.id.t2, R.id.t2_dot, R.id.t2_title, R.id.t2_meta}};
        JSONArray tasks = snapshot.optJSONArray("tasks");
        int shown = 0;
        for (int i = 0; tasks != null && i < Math.min(taskRows.length, tasks.length()); i++, shown++) {
            JSONObject task = tasks.optJSONObject(i);
            if (task == null) continue;
            int[] row = taskRows[i];
            fillRow(views, row[0], row[1], row[2], row[3], task.optString("title"), task.optBoolean("overdue") ? label(snapshot, "overdue", "") : "", "high".equals(task.optString("priority")) ? ORANGE : GREY);
            views.setTextColor(row[3], ORANGE);
            views.setOnClickPendingIntent(row[0], link(context, "noyau://todo/" + Uri.encode(task.optString("id")), 60 + i));
        }
        if (shown == 0) showEmpty(views, R.id.tasks_empty, label(snapshot, "noTasks", ""));
        return views;
    }

    private static void quotas(RemoteViews views, JSONObject snapshot, int[][] slots) {
        JSONArray quotas = snapshot.optJSONArray("quotas");
        for (int i = 0; quotas != null && i < Math.min(slots.length, quotas.length()); i++) {
            JSONObject quota = quotas.optJSONObject(i);
            if (quota == null) continue;
            int percent = Math.max(0, Math.min(100, quota.optInt("percent")));
            views.setViewVisibility(slots[i][0], View.VISIBLE);
            views.setTextViewText(slots[i][1], quota.optString("name"));
            views.setTextViewText(slots[i][2], percent + "%");
            views.setProgressBar(slots[i][3], 100, percent, false);
        }
    }

    private static void fillRow(RemoteViews views, int row, int dot, int title, int meta, String text, String detail, int color) {
        views.setViewVisibility(row, View.VISIBLE);
        views.setTextViewText(title, text);
        views.setTextViewText(meta, detail);
        views.setInt(dot, "setColorFilter", color);
    }

    private static void showEmpty(RemoteViews views, int id, String text) {
        views.setViewVisibility(id, View.VISIBLE);
        views.setTextViewText(id, text);
    }

    private static PendingIntent link(Context context, String url, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url), context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String label(JSONObject snapshot, String key, String fallback) {
        JSONObject labels = snapshot.optJSONObject("labels");
        String value = labels == null ? "" : labels.optString(key, "");
        return value.isEmpty() ? fallback : value;
    }

    private static String stateLabel(JSONObject snapshot, String state) {
        switch (state) {
            case "working": return label(snapshot, "working", "Working");
            case "waiting": return label(snapshot, "waitingState", "Waiting");
            case "done": return label(snapshot, "done", "Done");
            case "limited": return label(snapshot, "limited", "Quota");
            default: return label(snapshot, "idle", "Available");
        }
    }

    private static int quotaColor(int percent) {
        return percent <= 10 ? RED : percent <= 25 ? ORANGE : GREY;
    }

    private static String join(String a, String b) {
        if (a == null || a.isEmpty()) return b == null ? "" : b;
        if (b == null || b.isEmpty()) return a;
        return a + " · " + b;
    }
}
