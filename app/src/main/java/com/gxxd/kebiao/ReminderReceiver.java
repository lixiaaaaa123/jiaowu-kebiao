package com.gxxd.kebiao;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String title = intent.getStringExtra("title");
        String text = intent.getStringExtra("text");
        Notifier.show(ctx, title == null ? "上课提醒" : title, text == null ? "" : text);
    }
}