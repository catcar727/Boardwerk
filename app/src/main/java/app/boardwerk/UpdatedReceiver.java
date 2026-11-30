package app.boardwerk;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Nach einem Update: Version merken und BoardWerk wieder öffnen. */
public class UpdatedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        try {
            String v = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
            c.getSharedPreferences("boardwerk", Context.MODE_PRIVATE).edit().putString("updatedTo", v).apply();
        } catch (Exception ignored) {}
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { c.startActivity(open); } catch (Exception ignored) {}
        try {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel("update", "Updates", NotificationManager.IMPORTANCE_HIGH));
            PendingIntent pi = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new Notification.Builder(c, "update")
                    .setSmallIcon(R.drawable.ic_launcher_foreground)
                    .setContentTitle("BoardWerk aktualisiert")
                    .setContentText("Tippen zum Öffnen")
                    .setContentIntent(pi)
                    .setFullScreenIntent(pi, true)
                    .setAutoCancel(true)
                    .build();
            nm.notify(2, n);
        } catch (Exception ignored) {}
    }
}
