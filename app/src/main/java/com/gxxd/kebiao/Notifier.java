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

/**
 * 上课提醒：精确闹钟 + 通知。前端算好未来7天的提醒时间点传进来。
 */
public final class Notifier {

    private static final String CH = "gxxd_class";
    private static final String PREFS = "gxxd_prefs";
    private static final String K_PLAN = "remind_plan";
    private static final String K_ON = "remind_on";
    private static final String K_COUNT = "remind_count";
    private static final String ACTION = "com.gxxd.kebiao.REMIND";

    private Notifier() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static void ensureChannel(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CH, "上课提醒", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("上课前提醒与课程通知");
        nm.createNotificationChannel(ch);
    }

    public static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(K_ON, true);
    }

    public static void setEnabled(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(K_ON, on).apply();
    }

    /** json: [{ts:毫秒, title, text}] */
    public static void schedule(Context ctx, String json) {
        prefs(ctx).edit().putString(K_PLAN, json).apply();
        if (!isEnabled(ctx)) return;
        cancelAll(ctx);
        try {
            JSONArray arr = new JSONArray(json);
            AlarmManager am = ctx.getSystemService(AlarmManager.class);
            long now = System.currentTimeMillis();
            int code = 0;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                long ts = o.getLong("ts");
                if (ts <= now + 5000) continue;
                Intent it = new Intent(ctx, ReminderReceiver.class);
                it.setAction(ACTION);
                it.putExtra("title", o.optString("title", "上课提醒"));
                it.putExtra("text", o.optString("text", ""));
                PendingIntent pi = PendingIntent.getBroadcast(ctx, code, it,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ts, pi);
                } else {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ts, pi);
                }
                code++;
            }
            prefs(ctx).edit().putInt(K_COUNT, code).apply();
        } catch (Exception ignored) {}
    }

    public static void cancelAll(Context ctx) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        int n = prefs(ctx).getInt(K_COUNT, 0);
        for (int i = 0; i < n; i++) {
            Intent it = new Intent(ctx, ReminderReceiver.class);
            it.setAction(ACTION);
            PendingIntent pi = PendingIntent.getBroadcast(ctx, i, it,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            am.cancel(pi);
            pi.cancel();
        }
        prefs(ctx).edit().putInt(K_COUNT, 0).apply();
    }

    /** 开机后重排（过滤已过期时间点）。 */
    public static void reschedule(Context ctx) {
        String plan = prefs(ctx).getString(K_PLAN, null);
        if (plan == null || !isEnabled(ctx)) return;
        try {
            JSONArray arr = new JSONArray(plan);
            JSONArray keep = new JSONArray();
            long now = System.currentTimeMillis();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                if (o.getLong("ts") > now) keep.put(o);
            }
            schedule(ctx, keep.toString());
        } catch (Exception ignored) {}
    }

    public static void show(Context ctx, String title, String text) {
        ensureChannel(ctx);
        Notification n = new Notification.Builder(ctx, CH)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .build();
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        nm.notify((int) (System.currentTimeMillis() % 100000), n);
    }
}