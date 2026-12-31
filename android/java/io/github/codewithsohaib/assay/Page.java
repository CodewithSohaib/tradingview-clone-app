package io.github.codewithsohaib.assay;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The web page that is Assay. There is one for the whole app, and it does not belong to the screen:
 * while alerts are being watched it goes on working with the app closed. All its files come from
 * inside the app; the only way out is Net.
 */
final class Page {
    private static final String HOST = "appassets.androidplatform.net", HOME = "https://" + HOST + "/";
    // Nothing on the page, custom scripts included, may talk to any other site.
    private static final String RULES = "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; worker-src blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'";
    private static final Map<String, String> TYPES = Map.of("html", "text/html", "js", "text/javascript", "css", "text/css", "woff2", "font/woff2", "svg", "image/svg+xml", "csv", "text/csv");
    private static Page one;

    private final Context app;
    private final MutableContextWrapper face;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newCachedThreadPool();
    private final Map<Integer, String> stash = new ConcurrentHashMap<>();
    private final AtomicInteger count = new AtomicInteger();
    private final List<String> later = new ArrayList<>();
    private volatile MainActivity screen;
    private volatile boolean away = true;
    private WebView web;
    private MainActivity known;
    private boolean ready, beatDue;

    static Page get(Context c) { if (one == null) one = new Page(c.getApplicationContext()); return one; }
    static Page now() { return one; }
    private Page(Context app) {
        this.app = app;
        face = new MutableContextWrapper(app);
        if (testing()) Net.standIn = app.getSharedPreferences("test", Context.MODE_PRIVATE).getString("standIn", null);
    }

    private boolean testing() { return (app.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0; }

    // ---------------------------------------------------------------- the page itself
    @SuppressLint("SetJavaScriptEnabled")
    private void make() {
        ready = false;
        WebView.setWebContentsDebuggingEnabled(testing());
        web = new WebView(face);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setSupportZoom(false);
        s.setMediaPlaybackRequiresUserGesture(false);       // an alert may ring without a tap
        s.setTextZoom(Math.min(s.getTextZoom(), 115));
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setBackgroundColor(app.getColor(R.color.frame));
        web.addJavascriptInterface(new Bridge(), "AssayPhone");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        if (away) {
            DisplayMetrics d = app.getResources().getDisplayMetrics();
            web.measure(View.MeasureSpec.makeMeasureSpec(d.widthPixels, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(d.heightPixels, View.MeasureSpec.EXACTLY));
            web.layout(0, 0, d.widthPixels, d.heightPixels);
        }
        web.loadUrl(HOME);
    }
    private void unhook() { if (web != null && web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web); }
    private void drop() { if (web == null) return; unhook(); web.destroy(); web = null; ready = false; }
    /** Starts the page afresh after it stopped answering, or after Android took its memory. */
    void restart() { drop(); if (!away && screen != null) enter(screen); else if (WatchService.wanted(app)) make(); }

    void enter(MainActivity a) {
        boolean fresh = web == null;
        screen = a; away = false;
        face.setBaseContext(a);
        // When the phone changes its colours or wallpaper, Android rebuilds the screen with resources that lack
        // the WebView's own, and the next list or colour picker of the page would crash. Any new WebView adds them again.
        look("before", a);
        if (!fresh && known != a) try { new WebView(a).destroy(); } catch (RuntimeException e) { Log.w("Assay", "WebView resources: " + e); }
        look("after", a);
        known = a;
        if (fresh) make();
        unhook();
        a.box.addView(web, 0, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.resumeTimers();
        web.onResume();
        web.requestFocus();
        if (!fresh) { tell("back", "null"); look(a); }
        tell("state", state());
    }
    private void look(String when, Context a) {
        String p = WebView.getCurrentWebViewPackage().packageName;
        StringBuilder s = new StringBuilder(when);
        for (Context c : new Context[] {a, app, face, web == null ? app : web.getContext()}) {
            s.append(" | ").append(c.getClass().getSimpleName()).append(' ').append(Integer.toHexString(System.identityHashCode(c.getResources()))).append(" ids");
            for (String n : new String[] {"style/SelectPopupDialog", "layout/color_picker_dialog_title", "string/color_picker_dialog_title"}) s.append(' ').append(Integer.toHexString(c.getResources().getIdentifier(n, null, p)));
            s.append(" libs ").append(c.getApplicationInfo().sharedLibraryFiles == null ? 0 : c.getApplicationInfo().sharedLibraryFiles.length);
        }
        Log.i("Assay", s.toString());
    }
    void leave(MainActivity a) {
        if (screen != a || away) return;
        away = true;
        tell("away", "null");
        main.postDelayed(this::settle, 700);
    }
    void gone(MainActivity a) { if (screen == a) screen = null; if (known == a) known = null; }
    /** Out of sight. An attached page would count as hidden and be slowed down, a detached one keeps its pace. */
    void settle() {
        if (!away || web == null) return;
        unhook();
        face.setBaseContext(app);
        if (!WatchService.wanted(app)) { web.onPause(); web.pauseTimers(); }
    }
    void beat() {
        if (web == null) make(); else if (away) { web.resumeTimers(); web.onResume(); }
        if (ready) tell("beat", "null"); else beatDue = true;
    }
    /** The phone's back button. The page closes its top thing; with nothing left to close, the app steps aside. */
    void back(Runnable nothing) {
        if (web == null || !ready) { nothing.run(); return; }
        web.evaluateJavascript("String(window.assayBack?window.assayBack():false)", v -> { if (!"\"true\"".equals(v)) nothing.run(); });
    }
    void tell(String name, String json) {
        String code = "window.assayShell&&assayShell(" + JSONObject.quote(name) + "," + json + ")";
        main.post(() -> { if (ready && web != null) web.evaluateJavascript(code, null); else if (!"back".equals(name) && !"away".equals(name)) later.add(code); });
    }
    private static boolean night(Context c) { return (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES; }
    void look(Context c) { if (web != null && ready) web.evaluateJavascript("document.documentElement.dataset.theme='" + (night(c) ? "dark" : "light") + "'", null); }

    // ---------------------------------------------------------------- what the page may load
    private final class Client extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            String kind = u.getScheme();
            if (!"https".equals(kind) && !"http".equals(kind)) return null;
            if (!HOST.equals(u.getHost()) || !"https".equals(kind)) return reply(403, "text/plain", new ByteArrayInputStream(new byte[0]));
            String path = u.getPath();
            if ("/net".equals(path)) {
                String what = null;
                try { what = stash.remove(Integer.parseInt(String.valueOf(u.getQueryParameter("id")))); } catch (NumberFormatException e) { /* refused below */ }
                return reply(what == null ? 404 : 200, "text/plain", what == null ? new ByteArrayInputStream(new byte[0]) : new Net(app, what));
            }
            return file(path == null || "/".equals(path) ? "index.html" : path.substring(1));
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(HOME); }
        @Override public void onPageStarted(WebView v, String url, Bitmap b) { ready = false; }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { Log.w("Assay", "The page was closed by Android"); main.post(Page.this::restart); return true; }
    }
    private WebResourceResponse file(String name) {
        String type = TYPES.get(name.substring(name.lastIndexOf('.') + 1));
        try {
            InputStream in = app.getAssets().open("www/" + name);
            if (name.equals("index.html")) {
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
                in.close();
                Context c = screen != null ? screen : app;
                in = new ByteArrayInputStream(o.toString("UTF-8").replace("<html lang=\"en\">", "<html lang=\"en\" data-theme=\"" + (night(c) ? "dark" : "light") + "\">").getBytes(StandardCharsets.UTF_8));
            }
            return reply(200, type == null ? "application/octet-stream" : type, in);
        } catch (IOException e) { return reply(404, "text/plain", new ByteArrayInputStream(new byte[0])); }
    }
    private static WebResourceResponse reply(int code, String type, InputStream in) {
        Map<String, String> h = new HashMap<>();
        h.put("Content-Security-Policy", RULES);
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, code, code == 200 ? "OK" : "No", h, in);
    }
    private final class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> to, FileChooserParams p) { MainActivity s = screen; if (s == null) return false; s.pick(to); return true; }
        @Override public boolean onConsoleMessage(ConsoleMessage m) { Log.println(m.messageLevel() == ConsoleMessage.MessageLevel.ERROR ? Log.ERROR : Log.INFO, "AssayPage", m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")"); return true; }
    }

    // ---------------------------------------------------------------- what the page may ask the phone
    /** Called by the page, on a thread of its own. */
    private final class Bridge {
        @JavascriptInterface public String state() { return Page.this.state(); }
        @JavascriptInterface public int stash(String x) { int id = count.incrementAndGet(); stash.put(id, x); return id; }
        @JavascriptInterface public void ready() {
            main.post(() -> {
                ready = true;
                for (String code : later) web.evaluateJavascript(code, null);
                later.clear();
                tell(away ? "away" : "back", "null");         // it may have changed while the page was loading
                if (beatDue) { beatDue = false; tell("beat", "null"); }
            });
        }
        @JavascriptInterface public void look(boolean dark) { main.post(() -> { if (screen != null) screen.paint(dark); }); }
        @JavascriptInterface public void note(String x) { main.post(() -> ring(x)); }
        @JavascriptInterface public void watch(String x) { JSONObject o = read(x); main.post(() -> WatchService.set(app, o.optBoolean("on"), o.optInt("n"))); }
        @JavascriptInterface public void rest(String x) { JSONObject o = read(x); main.post(() -> WatchService.rest(o.optString("text"), o.optInt("next", 60))); }
        @JavascriptInterface public void find() { work.execute(() -> tell("found", Net.find(app).toString())); }
        @JavascriptInterface public void ask(String what) { main.post(() -> { if (screen != null) screen.ask(what); else tell("state", Page.this.state()); }); }
        @JavascriptInterface public void save(String name, String type, String data) { work.execute(() -> keep(name.replaceAll("[^\\w.-]", "_"), type, Base64.decode(data, Base64.DEFAULT))); }
        /** Opens ntfy or the Play Store. Returns whether there was an app for it. */
        @JavascriptInterface public boolean open(String to) {
            Uri u = Uri.parse(to);
            boolean shop = "market".equals(u.getScheme());
            if (screen == null || !(shop || "ntfy".equals(u.getScheme()))) return false;
            if (go(u)) return true;
            return shop && go(Uri.parse("https://play.google.com/store/apps/details?id=" + u.getQueryParameter("id")));
        }
    }
    private boolean go(Uri u) { try { app.startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (ActivityNotFoundException e) { return false; } }
    private static JSONObject read(String x) { try { return new JSONObject(x); } catch (JSONException e) { return new JSONObject(); } }

    String state() {
        try {
            return new JSONObject().put("version", app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName).put("sdk", Build.VERSION.SDK_INT).put("maker", Build.MANUFACTURER).put("model", Build.MODEL)
                .put("notes", notes()).put("battery", app.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(app.getPackageName())).put("watching", WatchService.wanted(app)).put("away", away).toString();
        } catch (Exception e) { return "{}"; }
    }
    private String notes() {
        NotificationManager m = app.getSystemService(NotificationManager.class);
        if (m.areNotificationsEnabled()) {
            channels(app);
            NotificationChannel c = m.getNotificationChannel("alerts");
            return c != null && c.getImportance() == NotificationManager.IMPORTANCE_NONE ? "denied" : "granted";
        }
        MainActivity s = screen;
        boolean first = !app.getSharedPreferences("asked", Context.MODE_PRIVATE).getBoolean("notes", false);
        return Build.VERSION.SDK_INT >= 33 && (first || (s != null && s.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))) ? "ask" : "denied";
    }
    static void channels(Context c) {
        NotificationChannel a = new NotificationChannel("alerts", "Price alerts", NotificationManager.IMPORTANCE_HIGH), w = new NotificationChannel("watch", "Watching alerts", NotificationManager.IMPORTANCE_LOW);
        a.setDescription("Rings when one of your alerts goes off.");
        a.enableVibration(true);
        a.setVibrationPattern(new long[] {0, 260, 120, 260});
        a.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        w.setDescription("The small silent note Android shows while this phone checks your alerts.");
        w.setShowBadge(false);
        c.getSystemService(NotificationManager.class).createNotificationChannels(List.of(a, w));
    }
    /** An alert went off. With the app open the page shows it itself. */
    private void ring(String x) {
        if (!away) return;
        JSONObject o = read(x);
        int id = 100 + count.incrementAndGet();
        Uri to = new Uri.Builder().scheme("assay").authority("show").appendQueryParameter("m", o.optString("market")).appendQueryParameter("tf", o.isNull("tf") ? "" : o.optString("tf")).build();
        PendingIntent open = PendingIntent.getActivity(app, id, new Intent(Intent.ACTION_VIEW, to, app, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        channels(app);
        app.getSystemService(NotificationManager.class).notify(id, new Notification.Builder(app, "alerts").setSmallIcon(R.drawable.ic_note).setColor(0xFFE8251A)
            .setContentTitle(o.optString("title")).setContentText(o.optString("text")).setStyle(new Notification.BigTextStyle().bigText(o.optString("text")))
            .setCategory(Notification.CATEGORY_ALARM).setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open).setAutoCancel(true).setShowWhen(true).build());
    }
    private void keep(String name, String type, byte[] data) {
        if (Build.VERSION.SDK_INT < 29) { main.post(() -> { if (screen != null) screen.save(name, type, data); else tell("saved", "{\"ok\":false}"); }); return; }
        ContentResolver r = app.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, type);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        boolean ok = false;
        Uri u = null;
        try {
            u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            try (OutputStream o = r.openOutputStream(u)) { o.write(data); ok = true; }
        } catch (Exception e) { Log.w("Assay", "Not saved: " + e); if (u != null) r.delete(u, null, null); }
        tell("saved", "{\"ok\":" + ok + "}");
    }
}
