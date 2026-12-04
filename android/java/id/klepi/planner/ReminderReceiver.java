package id.klepi.planner;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String t = i.getStringExtra("title");
        if (t == null) return;
        Notif.show(c, i.getIntExtra("id", 2000), t, i.getStringExtra("body"));
    }
}
