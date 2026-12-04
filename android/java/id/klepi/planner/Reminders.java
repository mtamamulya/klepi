package id.klepi.planner;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

/** Menjadwalkan pengingat ke AlarmManager supaya tetap muncul walau aplikasi ditutup. */
final class Reminders {
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("klepi", Context.MODE_PRIVATE);
    }

    static void save(Context c, String json) {
        prefs(c).edit().putString("rem", json).apply();
    }

    static PendingIntent pi(Context c, int i, String title, String body) {
        Intent it = new Intent(c, ReminderReceiver.class);
        it.setAction("id.klepi.REMIND." + i);
        if (title != null) {
            it.putExtra("title", title);
            it.putExtra("body", body);
            it.putExtra("id", 2000 + i);
        }
        return PendingIntent.getBroadcast(c, 1000 + i, it, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void schedule(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences p = prefs(c);
        int old = p.getInt("remN", 0);
        for (int i = 0; i < old; i++) am.cancel(pi(c, i, null, null));
        int n = 0;
        try {
            JSONArray a = new JSONArray(p.getString("rem", "[]"));
            long now = System.currentTimeMillis();
            boolean exact = true;
            if (Build.VERSION.SDK_INT >= 31) {
                try {
                    exact = (Boolean) AlarmManager.class.getMethod("canScheduleExactAlarms").invoke(am);
                } catch (Exception e) {
                    exact = false;
                }
            }
            for (int i = 0; i < a.length() && n < 40; i++) {
                JSONObject o = a.getJSONObject(i);
                long at = o.getLong("at");
                if (at <= now) continue;
                PendingIntent pi = pi(c, n, o.optString("title"), o.optString("body"));
                try {
                    if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                    else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                } catch (SecurityException se) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                }
                n++;
            }
        } catch (Exception ignored) {
        }
        p.edit().putInt("remN", n).apply();
    }
}
