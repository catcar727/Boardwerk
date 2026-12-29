package app.boardwerk;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;

/**
 * Umzug zu Google Play (Oberfläche: umzug.js): erinnert alle zwei Tage um 18 Uhr daran,
 * Chris die Google-Adresse zu schicken, bis „Adresse geschickt“ eingeschaltet ist. Alles nur auf dem Gerät.
 */
public class Umzug extends BroadcastReceiver {
    private static final String ACTION = "app.boardwerk.UMZUG";
    private static final int EVERY_DAYS = 2;

    private static SharedPreferences p(Context c) { return c.getSharedPreferences("umzug", Context.MODE_PRIVATE); }

    static boolean sent(Context c) { return p(c).getBoolean("sent", false); }

    static void setSent(Context c, boolean on) {
        p(c).edit().putBoolean("sent", on).apply();
        if (on) c.getSystemService(NotificationManager.class).cancel(41);
        schedule(c);
    }

    /** Wecker auf das nächste 18 Uhr stellen; löschen, sobald die Adresse geschickt ist. */
    static void schedule(Context c) {
        try {
            AlarmManager am = c.getSystemService(AlarmManager.class);
            PendingIntent pi = PendingIntent.getBroadcast(c, 41, new Intent(c, Umzug.class).setAction(ACTION),
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            am.cancel(pi);
            if (sent(c)) return;
            LocalDateTime at = LocalDateTime.of(LocalDate.now(), LocalTime.of(18, 0));
            if (!at.isAfter(LocalDateTime.now().plusSeconds(30))) at = at.plusDays(1);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(), pi);
        } catch (Exception ignored) {
        }
    }

    /** Wecker, Neustart des Handys und App-Update. */
    @Override
    public void onReceive(Context c, Intent intent) {
        if (!ACTION.equals(intent.getAction())) { schedule(c); return; }
        long today = LocalDate.now().toEpochDay(), last = p(c).getLong("last", 0);
        // „last > today“: Uhr des Handys wurde zurückgestellt
        if (!sent(c) && (today - last >= EVERY_DAYS || last > today)) {
            p(c).edit().putLong("last", today).apply();
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel("umzug", "Umzug zu Google Play", NotificationManager.IMPORTANCE_DEFAULT));
            PendingIntent pi = PendingIntent.getActivity(c, 41, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            String text = "Bitte schick Chris deine Google-E-Mail-Adresse, damit du auch später Updates bekommst.";
            nm.notify(41, new Notification.Builder(c, "umzug")
                    .setSmallIcon(R.drawable.ic_launcher_foreground)
                    .setContentTitle("BoardWerk kommt in den Play Store")
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build());
        }
        schedule(c);
    }
}
