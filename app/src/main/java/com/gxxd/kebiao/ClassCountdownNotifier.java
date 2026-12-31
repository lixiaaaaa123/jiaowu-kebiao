package com.gxxd.kebiao;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 上课倒计时：上课期间在通知栏常驻显示距下课还剩多久，下课后自动消失。
 * 不使用前台服务，只在上课时间段内用一次性闹钟刷新进度，并依靠系统 Chronometer 走秒。
 */
public final class ClassCountdownNotifier {

    private static final String CH = "class_countdown";
    private static final String PREFS = "gxxd_prefs";
    private static final String K_ON = "countdown_notify_on";
    private static final String K_PLAN = "countdown_plan";
    private static final int NOTIFY_ID = 42001;
    private static final int REQ_OPEN = 42002;
    private static final int REQ_ALARM = 42003;
    private static final String ACTION_ALARM = "com.gxxd.kebiao.COUNTDOWN_ALARM";

    private ClassCountdownNotifier() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void ensureChannel(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CH, "上课倒计时", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("上课期间在通知栏显示距下课还剩多久");
        ch.setShowBadge(false);
        ch.enableVibration(false);
        ch.setSound(null, null);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    public static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(K_ON, false);
    }

    public static void setEnabled(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(K_ON, on).apply();
        if (on) refresh(ctx);
        else {
            cancelNotification(ctx);
            cancelAlarm(ctx);
        }
    }

    public static void setPlan(Context ctx, String json) {
        prefs(ctx).edit().putString(K_PLAN, json == null ? "[]" : json).apply();
        refresh(ctx);
    }

    /** 开机、改时间/时区、应用更新后重排。 */
    public static void refresh(Context ctx) {
        ensureChannel(ctx);
        if (!isEnabled(ctx)) {
            cancelNotification(ctx);
            cancelAlarm(ctx);
            return;
        }
        long now = System.currentTimeMillis();
        List<Session> sessions = loadSessions(ctx);
        Session cur = null, next = null;
        for (Session s : sessions) {
            if (s.start <= now && now < s.end) {
                if (cur == null) cur = s;
            } else if (s.start > now) {
                if (next == null || s.start < next.start) next = s;
            }
        }
        if (cur != null) {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            boolean canNotify = nm != null && nm.areNotificationsEnabled();
            if (canNotify) {
                show(ctx, cur, true);
                long nextMinute = (now / 60000L + 1L) * 60000L + 800L;
                scheduleAlarm(ctx, Math.min(nextMinute, cur.end));
            } else {
                cancelNotification(ctx);
                scheduleAlarm(ctx, cur.end);
            }
            return;
        }
        cancelNotification(ctx);
        if (next != null) scheduleAlarm(ctx, next.start);
        else cancelAlarm(ctx);
    }

    public static void onAlarm(Context ctx) {
        refresh(ctx);
    }

    /** 设置页预览：发一条 40 分钟的示例倒计时通知。 */
    public static void showTest(Context ctx) {
        ensureChannel(ctx);
        long now = System.currentTimeMillis();
        Session s = new Session();
        s.start = now - 5 * 60000L;
        s.end = now + 40 * 60000L;
        s.name = "高等数学";
        s.room = "教A101";
        s.period = 3;
        s.len = 2;
        show(ctx, s, false);
    }

    private static void show(Context ctx, Session s, boolean ongoing) {
        ensureChannel(ctx);
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;

        long total = Math.max(1000L, s.end - s.start);
        long elapsed = Math.max(0L, Math.min(total, System.currentTimeMillis() - s.start));
        int pct = (int) Math.round(elapsed * 100.0 / total);

        String title = "正在上课 · " + (s.name == null || s.name.isEmpty() ? "课程" : s.name);
        StringBuilder sub = new StringBuilder();
        if (s.room != null && !s.room.isEmpty()) sub.append(s.room);
        if (s.period > 0) {
            if (sub.length() > 0) sub.append(" · ");
            sub.append("第").append(s.period);
            if (s.len > 1) sub.append("-").append(s.period + s.len - 1);
            sub.append("节");
        }

        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.putExtra("open_today", true);
        PendingIntent pi = PendingIntent.getActivity(ctx, REQ_OPEN, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = new Notification.Builder(ctx, CH)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(ctx.getColor(R.color.notify_accent))
                .setContentTitle(title)
                .setContentText("距下课还有")
                .setSubText(sub.length() > 0 ? sub.toString() : null)
                .setWhen(s.end)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setProgress(100, pct, false)
                .setOngoing(ongoing)
                .setAutoCancel(!ongoing)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_STOPWATCH)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(pi);
        nm.notify(NOTIFY_ID, b.build());
    }

    private static void cancelNotification(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel(NOTIFY_ID);
    }

    private static void scheduleAlarm(Context ctx, long triggerAt) {
        long now = System.currentTimeMillis();
        if (triggerAt <= now) triggerAt = now + 500L;
        Intent it = new Intent(ctx, ClassCountdownReceiver.class);
        it.setAction(ACTION_ALARM);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, REQ_ALARM, it,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am == null) return;
        if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        } else {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        }
    }

    private static void cancelAlarm(Context ctx) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am == null) return;
        Intent it = new Intent(ctx, ClassCountdownReceiver.class);
        it.setAction(ACTION_ALARM);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, REQ_ALARM, it,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.cancel(pi);
        pi.cancel();
    }

    private static List<Session> loadSessions(Context ctx) {
        List<Session> out = new ArrayList<>();
        String raw = prefs(ctx).getString(K_PLAN, null);
        if (raw == null || raw.isEmpty()) return out;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                Session s = new Session();
                s.start = o.optLong("start", 0L);
                s.end = o.optLong("end", 0L);
                if (s.start <= 0L || s.end <= s.start) continue;
                s.name = o.optString("name", "课程");
                s.room = o.optString("room", "");
                s.period = o.optInt("period", 0);
                s.len = Math.max(1, o.optInt("len", 1));
                out.add(s);
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static final class Session {
        long start;
        long end;
        String name;
        String room;
        int period;
        int len;
    }
}
