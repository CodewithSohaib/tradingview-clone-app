package io.github.codewithsohaib.assay;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

/**
 * Keeps the alerts working while the app is closed. Android allows that only with a small permanent
 * note on the screen. About once a minute an alarm wakes the phone, the page checks the alerts, and
 * the phone may sleep again.
 */
public final class WatchService extends Service {
    private static final String BEAT = "beat", STOP = "stop";
    private static WatchService live;

    private PowerManager.WakeLock awake;
    private String text = "";
    private int misses;
    private boolean up;

    private static SharedPreferences kept(Context c) { return c.getSharedPreferences("watch", MODE_PRIVATE); }
    static boolean wanted(Context c) { return kept(c).getBoolean("on", false); }
    /** Puts the note up again: Android drops it while notifications are not allowed yet. */
    static void renew() { if (live != null) live.show(); }

    /** The page says how many alerts it wants watched. */
    static void set(Context c, boolean on, int n) {
        boolean same = wanted(c) == on && kept(c).getInt("n", 0) == n;
        kept(c).edit().putBoolean("on", on).putInt("n", n).apply();
        if (on && live == null) start(c); else if (live != null && !on) live.quit(); else if (live != null && !same) live.show();
    }

    static void start(Context c) {
        // From the background Android can refuse. The next alarm, or opening the app, tries again.
        try { c.startForegroundService(new Intent(c, WatchService.class)); } catch (RuntimeException e) { Log.w("Assay", "Could not start watching: " + e); }
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        live = this;
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "assay:alerts");
        awake.setReferenceCounted(false);
    }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        String what = i == null ? null : i.getAction();
        if (!show()) { plan(this, 300); stopSelf(); return START_NOT_STICKY; }
        if (STOP.equals(what)) {
            kept(this).edit().putBoolean("on", false).apply();
            Page.get(this).tell("stopped", "null");
        }
        if (!wanted(this)) { quit(); return START_NOT_STICKY; }
        beat();
        return START_STICKY;
    }

    private void beat() {
        awake.acquire(40_000);
        plan(this, 60);               // in case no answer comes, or Android ends the app; a normal answer moves it
        Page p = Page.get(this);
        if (++misses > 3) { misses = 1; p.restart(); }
        p.beat();
    }

    /** The page has looked at every alert. */
    static void rest(String text, int next) {
        WatchService s = live;
        if (s == null) return;
        s.misses = 0;
        s.text = text;
        s.show();
        plan(s, Math.max(30, Math.min(3600, next)));
        if (s.awake.isHeld()) s.awake.release();
    }

    private static PendingIntent call(Context c, String what, int code) {
        return PendingIntent.getForegroundService(c, code, new Intent(c, WatchService.class).setAction(what), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** The next check. It also starts the app again if Android has ended it in the meantime. */
    static void plan(Context c, int seconds) {
        AlarmManager m = c.getSystemService(AlarmManager.class);
        long at = SystemClock.elapsedRealtime() + seconds * 1000L;
        PendingIntent p = call(c, BEAT, 1);
        if (Build.VERSION.SDK_INT < 31 || m.canScheduleExactAlarms()) m.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, p);
        else m.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, p);
    }

    /** Puts up or refreshes the permanent note. Returns whether Android let us. */
    private boolean show() {
        int n = kept(this).getInt("n", 0);
        Page.channels(this);
        PendingIntent open = PendingIntent.getActivity(this, 2, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = new Notification.Builder(this, "watch")
            .setSmallIcon(R.drawable.ic_note).setContentTitle(n == 1 ? "Watching 1 alert" : "Watching " + n + " alerts").setContentText(text)
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setCategory(Notification.CATEGORY_SERVICE)
            .addAction(new Notification.Action.Builder(null, "Stop", call(this, STOP, 3)).build());
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        if (up) { getSystemService(NotificationManager.class).notify(1, b.build()); return true; }
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE); else startForeground(1, b.build());
            return up = true;
        } catch (RuntimeException e) { Log.w("Assay", "Watching was refused: " + e); return false; }
    }

    private void quit() {
        getSystemService(AlarmManager.class).cancel(call(this, BEAT, 1));
        if (awake.isHeld()) awake.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        up = false;
        getSystemService(NotificationManager.class).cancel(1);
        stopSelf();
    }

    @Override public void onDestroy() {
        if (awake.isHeld()) awake.release();
        if (live == this) live = null;
        Page p = Page.now();
        if (p != null) p.settle();
        super.onDestroy();
    }
}
