package com.gxxd.kebiao;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ClassCountdownReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        ClassCountdownNotifier.onAlarm(ctx);
    }
}
