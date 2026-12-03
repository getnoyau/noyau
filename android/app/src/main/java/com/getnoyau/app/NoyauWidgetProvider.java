// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateUtils;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.HashMap;
import java.util.Map;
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
    private static final long STALE_MS = 30 * 60 * 1000L;
    private static final int GREEN = 0xFF8ED64A;
    private static final int ORANGE = 0xFFFF9F0A;
    private static final int BLUE = 0xFF5AB3FF;
    private static final int RED = 0xFFFF453A;
    private static final int GREY = 0xFF8A918C;

    static void saveSnapshot(Context context, String snapshot) {
        prefs(context).edit().putString(KEY_SNAPSHOT, snapshot).apply();
        updateAll(context);
    }

    static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NoyauWidgetProvider.class));
        for (int id : ids) render(context, manager, id);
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
        if (ACTION_TAB.equals(intent.getAction())) {
            String tab = intent.getStringExtra(EXTRA_TAB);
            prefs(context).edit().putString(KEY_TAB, tab == null ? "agents" : tab).apply();
            updateAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    static void render(Context context, AppWidgetManager manager, int id) {
        JSONObject snapshot = null;
        try {
            String raw = prefs(context).getString(KEY_SNAPSHOT, "");
            if (raw != null && !raw.isEmpty()) snapshot = new JSONObject(raw);
        } catch (Exception ignored) {
            snapshot = null;
        }
        String tab = prefs(context).getString(KEY_TAB, "agents");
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

    // "Task or tool · project · 12 min", else the engine and project as before.
    static String subtitle(JSONObject agent) {
        String doing = doing(agent);
        long since = agent.optLong("since", 0);
        String elapsed = since > 0 ? DateUtils.formatElapsedTime(Math.max(0, (System.currentTimeMillis() - since) / 1000)) : "";
        if (doing.isEmpty()) return join(join(agent.optString("engine"), agent.optString("project")), elapsed);
        return join(join(doing, agent.optString("project")), elapsed);
    }

    // ---- layouts

    private static RemoteViews small(Context context, JSONObject snapshot) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_small);
        if (!summary(context, views, snapshot)) {
            views.setViewVisibility(R.id.top, View.GONE);
            views.setViewVisibility(R.id.top_detail, View.GONE);
            views.setOnClickPendingIntent(R.id.widget_root, link(context, "noyau://home", 1));
            return views;
        }
        JSONObject top = snapshot.optJSONArray("agents") != null ? snapshot.optJSONArray("agents").optJSONObject(0) : null;
        if (top != null) {
            views.setTextViewText(R.id.top_name, top.optString("name"));
            views.setInt(R.id.top_dot, "setColorFilter", stateColor(top.optString("state")));
            String doing = doing(top);
            views.setTextViewText(R.id.top_detail, doing.isEmpty() ? join(top.optString("engine"), stateLabel(snapshot, top.optString("state"))) : doing);
        } else {
            views.setViewVisibility(R.id.top, View.GONE);
            views.setViewVisibility(R.id.top_detail, View.GONE);
        }
        quotas(views, snapshot, new int[][] {{R.id.q0, R.id.q0_name, R.id.q0_percent, R.id.q0_bar}, {R.id.q1, R.id.q1_name, R.id.q1_percent, R.id.q1_bar}});
        views.setOnClickPendingIntent(R.id.widget_root, link(context, top == null ? "noyau://home" : "noyau://agent/" + Uri.encode(top.optString("id")), 1));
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
        if (!summary(context, views, snapshot)) {
            for (int row : rows) views.setViewVisibility(row, View.GONE);
            return views;
        }
        int waiting = counts(snapshot, "waiting");
        if (waiting > 0) {
            views.setViewVisibility(R.id.waiting_line, View.VISIBLE);
            views.setTextViewText(R.id.waiting_line, label(snapshot, "waiting", waiting + ""));
        }
        quotas(views, snapshot, new int[][] {{R.id.q0, R.id.q0_name, R.id.q0_percent, R.id.q0_bar}, {R.id.q1, R.id.q1_name, R.id.q1_percent, R.id.q1_bar}});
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
            JSONArray agents = snapshot.optJSONArray("agents");
            for (int i = 0; agents != null && i < Math.min(3, agents.length()); i++, shown++) {
                JSONObject agent = agents.optJSONObject(i);
                if (agent == null) continue;
                String state = agent.optString("state");
                fillRow(views, rows[i], dots[i], titles[i], metas[i], agent.optString("name"), stateLabel(snapshot, state), stateColor(state));
                views.setTextColor(metas[i], stateColor(state));
                views.setOnClickPendingIntent(rows[i], link(context, "noyau://agent/" + Uri.encode(agent.optString("id")), 20 + i));
            }
            if (shown == 0) showEmpty(views, R.id.list_empty, label(snapshot, "noAgents", ""));
        }
        return views;
    }

    private static RemoteViews large(Context context, JSONObject snapshot) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_large);
        views.setOnClickPendingIntent(R.id.widget_root, link(context, "noyau://home", 3));
        views.setOnClickPendingIntent(R.id.sc_message, link(context, "noyau://message", 40));
        views.setOnClickPendingIntent(R.id.sc_dictate, link(context, "noyau://dictate", 41));
        views.setOnClickPendingIntent(R.id.sc_new, link(context, "noyau://new", 42));
        if (!summary(context, views, snapshot)) {
            views.setViewVisibility(R.id.section_agents, View.GONE);
            views.setViewVisibility(R.id.section_tasks, View.GONE);
            return views;
        }
        long updatedAt = snapshot.optLong("updatedAt", 0);
        if (updatedAt > 0) {
            long now = System.currentTimeMillis();
            CharSequence ago = DateUtils.getRelativeTimeSpanString(updatedAt, now, DateUtils.MINUTE_IN_MILLIS, DateUtils.FORMAT_ABBREV_RELATIVE);
            views.setTextViewText(R.id.updated, ago);
            views.setTextColor(R.id.updated, now - updatedAt > STALE_MS ? ORANGE : context.getColor(R.color.noyau_widget_muted));
        }
        chip(views, R.id.chip_waiting, counts(snapshot, "waiting"), "⏳ ");
        chip(views, R.id.chip_done, counts(snapshot, "done"), "✓ ");
        int[][] agentRows = {{R.id.a0, R.id.a0_dot, R.id.a0_title, R.id.a0_meta, R.id.a0_sub}, {R.id.a1, R.id.a1_dot, R.id.a1_title, R.id.a1_meta, R.id.a1_sub}, {R.id.a2, R.id.a2_dot, R.id.a2_title, R.id.a2_meta, R.id.a2_sub}};
        JSONArray agents = snapshot.optJSONArray("agents");
        for (int i = 0; agents != null && i < Math.min(agentRows.length, agents.length()); i++) {
            JSONObject agent = agents.optJSONObject(i);
            if (agent == null) continue;
            int[] row = agentRows[i];
            String state = agent.optString("state");
            fillRow(views, row[0], row[1], row[2], row[3], agent.optString("name"), stateLabel(snapshot, state), stateColor(state));
            views.setTextColor(row[3], stateColor(state));
            views.setTextViewText(row[4], subtitle(agent));
            views.setOnClickPendingIntent(row[0], link(context, "noyau://agent/" + Uri.encode(agent.optString("id")), 50 + i));
        }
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

    // Header, headline and waiting badge shared by every size; false when the app has not written anything yet (or signed out).
    private static boolean summary(Context context, RemoteViews views, JSONObject snapshot) {
        if (snapshot == null) {
            views.setTextViewText(R.id.headline, context.getString(R.string.widget_label));
            views.setViewVisibility(R.id.empty, View.VISIBLE);
            return false;
        }
        views.setViewVisibility(R.id.empty, View.GONE);
        views.setTextViewText(R.id.headline, label(snapshot, "headline", counts(snapshot, "working") + ""));
        int waiting = counts(snapshot, "waiting");
        try {
            views.setViewVisibility(R.id.waiting_badge, waiting > 0 ? View.VISIBLE : View.GONE);
            views.setTextViewText(R.id.waiting_badge, "⏳ " + waiting);
        } catch (Exception ignored) {
            // The large layout shows chips instead of the badge.
        }
        return true;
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

    private static void chip(RemoteViews views, int id, int count, String prefix) {
        views.setViewVisibility(id, count > 0 ? View.VISIBLE : View.GONE);
        views.setTextViewText(id, prefix + count);
    }

    private static PendingIntent link(Context context, String url, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url), context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static int counts(JSONObject snapshot, String key) {
        JSONObject counts = snapshot.optJSONObject("counts");
        return counts == null ? 0 : counts.optInt(key, 0);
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

    private static int stateColor(String state) {
        switch (state) {
            case "working": return GREEN;
            case "waiting": return ORANGE;
            case "done": return BLUE;
            case "limited": return RED;
            default: return GREY;
        }
    }

    private static int quotaColor(int percent) {
        return percent <= 10 ? RED : percent <= 25 ? ORANGE : GREEN;
    }

    private static String join(String a, String b) {
        if (a == null || a.isEmpty()) return b == null ? "" : b;
        if (b == null || b.isEmpty()) return a;
        return a + " · " + b;
    }
}
