package io.github.codewithsohaib.assay;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import java.io.OutputStream;
import java.util.List;
import org.json.JSONObject;

/** The screen: the page, with room kept free for the phone's own bars and keyboard. */
public final class MainActivity extends Activity {
    private static final int NOTES = 1, BATTERY = 2, PICK = 3, SAVE = 4;

    FrameLayout box;
    private View top, foot;
    private ValueCallback<Uri[]> files;
    private byte[] data;
    private boolean usable;

    @Override protected void onCreate(Bundle old) {
        super.onCreate(null);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 && getIntent().hasExtra("standIn")) {
            String s = getIntent().getStringExtra("standIn");
            Net.standIn = s == null || s.isEmpty() ? null : s;
            getSharedPreferences("test", MODE_PRIVATE).edit().putString("standIn", Net.standIn).commit();
        }
        Window w = getWindow();
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) w.setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) w.setDecorFitsSystemWindows(false);
        else w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(getColor(R.color.head));
        root.addView(top = new View(this), new LinearLayout.LayoutParams(-1, 0));
        root.addView(box = new FrameLayout(this), new LinearLayout.LayoutParams(-1, 0, 1));
        root.addView(foot = new View(this), new LinearLayout.LayoutParams(-1, 0));
        box.setBackgroundColor(getColor(R.color.frame));
        root.setOnApplyWindowInsetsListener((v, in) -> {
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets s = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                l = s.left; t = s.top; r = s.right; b = Math.max(s.bottom, in.getInsets(WindowInsets.Type.ime()).bottom);
            } else { l = in.getSystemWindowInsetLeft(); t = in.getSystemWindowInsetTop(); r = in.getSystemWindowInsetRight(); b = in.getSystemWindowInsetBottom(); }
            top.getLayoutParams().height = t;
            foot.getLayoutParams().height = b;
            root.setPadding(l, 0, r, 0);
            root.requestLayout();
            return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : in.consumeSystemWindowInsets();
        });
        // Dragging the price scale at the edge must not count as the phone's back gesture.
        if (Build.VERSION.SDK_INT >= 29) box.addOnLayoutChangeListener((v, l, t, r, b, a1, a2, a3, a4) -> {
            float dp = getResources().getDisplayMetrics().density;
            int wide = r - l, tall = b - t, h = Math.min(tall, (int) (200 * dp)), y = Math.max(0, (int) (tall * 0.45f) - h / 2), e = (int) (44 * dp);
            box.setSystemGestureExclusionRects(List.of(new Rect(0, y, e, y + h), new Rect(wide - e, y, wide, y + h)));
        });
        setContentView(root);
        paint((getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        usable = current();
        if (usable) open(getIntent());
    }

    /** The charts need a WebView from 2023 or later. Phones update it through the Play Store. */
    private boolean current() {
        PackageInfo p = WebView.getCurrentWebViewPackage();
        int v = 0;
        try { v = Integer.parseInt(p.versionName.split("\\.")[0]); } catch (RuntimeException e) { /* none, or not a number */ }
        if (v >= 111) return true;
        new AlertDialog.Builder(this).setTitle("One update first").setMessage("Assay draws its charts with Android System WebView, and the one on this phone is too old. Update it in the Play Store, then open Assay again.")
            .setPositiveButton("Open the Play Store", (d, i) -> { try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.webview"))); } catch (ActivityNotFoundException e) { /* no store */ } finish(); })
            .setNegativeButton("Close", (d, i) -> finish()).setCancelable(false).show();
        return false;
    }

    /** assay://show?m=GOLD&tf=15m, from an alert here or in ntfy. The page checks both words itself. */
    private void open(Intent i) {
        Uri u = i.getData();
        if (u == null || !"assay".equals(u.getScheme()) || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0 || u.isOpaque()) return;
        String m = u.getQueryParameter("m"), tf = u.getQueryParameter("tf");
        if (m == null || m.isEmpty()) return;
        try { Page.get(this).tell("show", new JSONObject().put("market", m).put("tf", tf == null ? "" : tf).toString()); } catch (org.json.JSONException e) { /* cannot happen */ }
    }
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); if (usable) open(i); }
    @Override protected void onStart() { super.onStart(); if (usable) Page.get(this).enter(this); }
    @Override protected void onResume() { super.onResume(); if (usable) Page.get(this).tell("state", Page.get(this).state()); }
    @Override protected void onStop() { super.onStop(); if (usable) Page.get(this).leave(this); }
    @Override protected void onDestroy() { super.onDestroy(); if (usable) Page.get(this).gone(this); }
    @Override public void onConfigurationChanged(Configuration c) { super.onConfigurationChanged(c); if (usable) Page.get(this).look(this); }
    @Override public boolean dispatchTouchEvent(MotionEvent e) { if (usable && e.getActionMasked() == MotionEvent.ACTION_DOWN) Page.get(this).mend(); return super.dispatchTouchEvent(e); }
    @Override public boolean dispatchKeyEvent(KeyEvent e) { if (usable && e.getAction() == KeyEvent.ACTION_DOWN) Page.get(this).mend(); return super.dispatchKeyEvent(e); }
    @Override public void onBackPressed() { if (usable) Page.get(this).back(() -> moveTaskToBack(true)); else super.onBackPressed(); }

    /** The strip behind the phone's own buttons takes the colour of the page. */
    void paint(boolean dark) {
        foot.setBackgroundColor(dark ? 0xFF20262B : 0xFFD5DBE0);
        box.setBackgroundColor(dark ? 0xFF20262B : 0xFFD5DBE0);
        if (Build.VERSION.SDK_INT >= 30) {
            int nav = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : nav, nav | WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
        } else {
            View d = getWindow().getDecorView();
            int s = d.getSystemUiVisibility() & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            d.setSystemUiVisibility(dark ? s & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : s | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }

    // ---------------------------------------------------------------- things only a screen can ask
    void ask(String what) {
        Uri me = Uri.parse("package:" + getPackageName());
        try {
            if ("notes".equals(what)) {
                boolean can = Build.VERSION.SDK_INT >= 33 && Page.get(this).state().contains("\"notes\":\"ask\"");
                getSharedPreferences("asked", MODE_PRIVATE).edit().putBoolean("notes", true).apply();
                if (can) requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTES);
                else startActivityForResult(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()), NOTES);
            } else if ("battery".equals(what)) startActivityForResult(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, me), BATTERY);
            else startActivityForResult(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, me), BATTERY);
        } catch (ActivityNotFoundException e) { Page.get(this).tell("state", Page.get(this).state()); }
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] ok) { WatchService.renew(); Page.get(this).tell("state", Page.get(this).state()); }
    void pick(ValueCallback<Uri[]> to) {
        if (files != null) files.onReceiveValue(null);
        files = to;
        try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK); } catch (ActivityNotFoundException e) { files = null; to.onReceiveValue(null); }
    }
    /** Phones before Android 10 ask where a file should go. */
    void save(String name, String type, byte[] bytes) {
        data = bytes;
        try { startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name), SAVE); } catch (ActivityNotFoundException e) { Page.get(this).tell("saved", "{\"ok\":false}"); }
    }
    @Override protected void onActivityResult(int code, int result, Intent i) {
        Page p = Page.get(this);
        if (code == PICK && files != null) { files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, i)); files = null; }
        if (code == NOTES || code == BATTERY) { WatchService.renew(); p.tell("state", p.state()); }
        if (code == SAVE) {
            boolean ok = false;
            if (result == RESULT_OK && i != null && i.getData() != null) try (OutputStream o = getContentResolver().openOutputStream(i.getData())) { o.write(data); ok = true; } catch (Exception e) { /* reported below */ }
            data = null;
            p.tell("saved", "{\"ok\":" + ok + "}");
        }
    }
}
