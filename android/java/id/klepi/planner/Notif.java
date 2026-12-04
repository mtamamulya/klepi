package id.klepi.planner;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Notifikasi. NotificationChannel (API 26+) dipanggil lewat refleksi karena dikompilasi dengan SDK 23. */
final class Notif {
    static final String CH = "klepi";

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            Class<?> cls = Class.forName("android.app.NotificationChannel");
            Object ch = cls.getConstructor(String.class, CharSequence.class, int.class)
                    .newInstance(CH, "Pengingat Klepi", 4 /* IMPORTANCE_HIGH */);
            cls.getMethod("setDescription", String.class).invoke(ch, "Agenda, tenggat tugas, dan ringkasan pagi");
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationManager.class.getMethod("createNotificationChannel", cls).invoke(nm, ch);
        } catch (Exception ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    static void show(Context c, int id, String title, String body) {
        try {
            ensureChannel(c);
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                b = Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(c, CH);
            } else {
                b = new Notification.Builder(c);
                b.setPriority(Notification.PRIORITY_HIGH);
                b.setDefaults(Notification.DEFAULT_ALL);
            }
            Intent open = new Intent(c, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            b.setSmallIcon(R.drawable.ic_notif)
                    .setColor(0xFF3F9A5A)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setContentIntent(pi);
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify(id, b.build());
        } catch (Exception ignored) {
        }
    }
}
