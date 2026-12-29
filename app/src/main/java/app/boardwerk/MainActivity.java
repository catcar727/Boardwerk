package app.boardwerk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final int REQ_PERM = 21, REQ_SAVE = 22, REQ_BT = 23;
    private WebView web;
    private final Handler h = new Handler(Looper.getMainLooper());
    private boolean ready = false;
    private Ble ble;
    private File pendingSave;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Umzug.schedule(this);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        ble = new Ble(this, (fn, json) -> js("window." + fn + "&&" + fn + "(" + json + ")"));
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setTextZoom(100);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("file:")) return false;
                openUrlNow(u);
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                ready = true;
                pushInsets(v.getRootWindowInsets());
            }
        });
        web.addJavascriptInterface(new Bridge(), "N");
        web.setOnApplyWindowInsetsListener((v, ins) -> {
            pushInsets(ins);
            return ins;
        });
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, new OnBackInvokedCallback() {
                        @Override public void onBackInvoked() { handleBack(); }
                    });
        }
    }

    @Override
    protected void onDestroy() {
        if (ble != null) { ble.stopScan(); ble.disconnect(); }
        super.onDestroy();
    }

    private void pushInsets(WindowInsets ins) {
        if (ins == null || !ready) return;
        float d = getResources().getDisplayMetrics().density;
        int top, bot;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets i = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = ins.getInsets(WindowInsets.Type.ime());
            top = i.top;
            bot = Math.max(i.bottom, ime.bottom);
        } else {
            top = ins.getSystemWindowInsetTop();
            bot = ins.getSystemWindowInsetBottom();
        }
        js("document.documentElement.style.setProperty('--sat','" + Math.round(top / d) + "px');"
                + "document.documentElement.style.setProperty('--sab','" + Math.round(bot / d) + "px')");
    }

    private void js(final String code) {
        h.post(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    private static String q(String s) {
        return JSONObject.quote(s == null ? "" : s);
    }

    private void handleBack() {
        web.evaluateJavascript("window.onBack?onBack():false", v -> {
            if (!"true".equals(v)) finish();
        });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() { handleBack(); }

    @Override
    protected void onResume() {
        super.onResume();
        if (ready) js("window.onResume&&onResume()");
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] p, int[] r) {
        super.onRequestPermissionsResult(req, p, r);
        js("window.onPerms&&onPerms(" + permsOk() + ")");
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_SAVE) {
            boolean ok = false;
            if (res == RESULT_OK && data != null && data.getData() != null && pendingSave != null) {
                try (InputStream in = new FileInputStream(pendingSave);
                     OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                    copy(in, out);
                    ok = true;
                } catch (Exception ignored) {}
            }
            js("window.onSaved&&onSaved(" + ok + ")");
            pendingSave = null;
        } else if (req == REQ_BT) {
            js("window.onBtState&&onBtState()");
        }
    }

    private boolean permsOk() {
        if (Build.VERSION.SDK_INT >= 31) {
            return checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                    && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void openUrlNow(String u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) {}
    }

    private static void copy(InputStream in, OutputStream out) throws java.io.IOException {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    private static String safe(String s) {
        return s.replaceAll("[^A-Za-z0-9._-]+", "_");
    }

    /** Datei teilen ("share") oder per Dateiauswahl speichern ("save"). */
    private void deliver(File f, String mime, String mode) {
        if ("save".equals(mode)) {
            pendingSave = f;
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(mime);
            i.putExtra(Intent.EXTRA_TITLE, f.getName());
            h.post(() -> {
                try { startActivityForResult(i, REQ_SAVE); } catch (Exception e) { js("window.onSaved&&onSaved(false)"); }
            });
            return;
        }
        Uri u = ShareProvider.uri(f.getName());
        Intent i = new Intent(Intent.ACTION_SEND);
        i.setType(mime);
        i.putExtra(Intent.EXTRA_STREAM, u);
        i.putExtra(Intent.EXTRA_SUBJECT, f.getName());
        i.setClipData(ClipData.newRawUri(f.getName(), u));
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        h.post(() -> startActivity(Intent.createChooser(i, f.getName())));
    }

    // ------------------------------------------------------------------ Bridge
    private class Bridge {
        @JavascriptInterface public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "?"; }
        }

        @JavascriptInterface public String deviceInfo() {
            return "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ") · " + Build.MANUFACTURER + " " + Build.MODEL;
        }

        @JavascriptInterface public String updatedTo() {
            String v = getSharedPreferences("boardwerk", MODE_PRIVATE).getString("updatedTo", "");
            getSharedPreferences("boardwerk", MODE_PRIVATE).edit().remove("updatedTo").apply();
            return v;
        }

        // --- Bluetooth
        @JavascriptInterface public String btState() {
            try {
                JSONObject o = new JSONObject();
                o.put("avail", ble.available());
                o.put("on", ble.enabled());
                o.put("perm", permsOk());
                o.put("conn", ble.connected());
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        @JavascriptInterface public void requestPerms() {
            List<String> p = new ArrayList<>();
            if (Build.VERSION.SDK_INT >= 31) {
                p.add(Manifest.permission.BLUETOOTH_SCAN);
                p.add(Manifest.permission.BLUETOOTH_CONNECT);
            } else {
                p.add(Manifest.permission.ACCESS_FINE_LOCATION);
            }
            if (Build.VERSION.SDK_INT >= 33) p.add(Manifest.permission.POST_NOTIFICATIONS);
            h.post(() -> requestPermissions(p.toArray(new String[0]), REQ_PERM));
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface public void enableBt() {
            h.post(() -> {
                try { startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQ_BT); }
                catch (Exception e) {
                    try { startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface public String scan() {
            if (!permsOk()) return "perm";
            final String[] r = {"ok"};
            r[0] = ble.startScan();
            return r[0];
        }

        @JavascriptInterface public void stopScan() { h.post(ble::stopScan); }

        @JavascriptInterface public String connect(String addr) {
            if (!permsOk()) return "perm";
            h.post(() -> {
                String r = ble.connect(addr);
                if (!"ok".equals(r)) js("window.onConnErr&&onConnErr(" + q(r) + ")");
            });
            return "ok";
        }

        @JavascriptInterface public void disconnect() { h.post(ble::disconnect); }

        @JavascriptInterface public void readAll() { h.post(ble::readAll); }

        @JavascriptInterface public void write(String charUuid, String hex) {
            h.post(() -> {
                if (!ble.write(charUuid, hex)) js("window.onTxErr&&onTxErr(" + q(hex) + ")");
            });
        }

        @JavascriptInterface public void rssi() { h.post(ble::readRssi); }

        @JavascriptInterface public void keepScreen(boolean on) {
            h.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        // --- Installierte Apps / APK-Export
        @JavascriptInterface public String apps() {
            JSONArray a = new JSONArray();
            PackageManager pm = getPackageManager();
            for (ApplicationInfo ai : pm.getInstalledApplications(0)) {
                if (ai.packageName.equals(getPackageName())) continue;
                boolean sys = (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0
                        && (ai.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0;
                if (sys) continue;
                try {
                    PackageInfo pi = pm.getPackageInfo(ai.packageName, 0);
                    JSONObject o = new JSONObject();
                    o.put("l", String.valueOf(pm.getApplicationLabel(ai)));
                    o.put("p", ai.packageName);
                    o.put("v", pi.versionName == null ? "" : pi.versionName);
                    long size = new File(ai.sourceDir).length();
                    int splits = ai.splitSourceDirs == null ? 0 : ai.splitSourceDirs.length;
                    if (ai.splitSourceDirs != null) for (String sp : ai.splitSourceDirs) size += new File(sp).length();
                    o.put("b", size);
                    o.put("sp", splits);
                    a.put(o);
                } catch (Exception ignored) {}
            }
            return a.toString();
        }

        /** Kopiert die APK einer installierten App und teilt bzw. speichert sie. */
        @JavascriptInterface public void exportApk(final String pkg, final String mode) {
            new Thread(() -> {
                try {
                    PackageManager pm = getPackageManager();
                    ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
                    PackageInfo pi = pm.getPackageInfo(pkg, 0);
                    String label = safe(String.valueOf(pm.getApplicationLabel(ai))).toLowerCase();
                    String ver = safe(pi.versionName == null ? "" : pi.versionName);
                    File dir = ShareProvider.dir(MainActivity.this);
                    File[] old = dir.listFiles();
                    if (old != null) for (File x : old) if (x.getName().endsWith(".apk") || x.getName().endsWith(".zip")) //noinspection ResultOfMethodCallIgnored
                        x.delete();
                    File f;
                    String mime;
                    if (ai.splitSourceDirs == null || ai.splitSourceDirs.length == 0) {
                        f = new File(dir, label + "-" + ver + ".apk");
                        try (InputStream in = new FileInputStream(ai.sourceDir); OutputStream out = new FileOutputStream(f)) { copy(in, out); }
                        mime = "application/vnd.android.package-archive";
                    } else {
                        // Split-APKs: alles zusammen als ZIP (base.apk + Teile)
                        f = new File(dir, label + "-" + ver + "-apks.zip");
                        try (java.util.zip.ZipOutputStream z = new java.util.zip.ZipOutputStream(new FileOutputStream(f))) {
                            List<String> all = new ArrayList<>();
                            all.add(ai.sourceDir);
                            for (String sp : ai.splitSourceDirs) all.add(sp);
                            for (String path : all) {
                                File src = new File(path);
                                z.putNextEntry(new java.util.zip.ZipEntry(src.getName()));
                                try (InputStream in = new FileInputStream(src)) { copy(in, z); }
                                z.closeEntry();
                            }
                        }
                        mime = "application/zip";
                    }
                    js("window.onExported&&onExported(" + q(f.getName()) + "," + f.length() + ")");
                    deliver(f, mime, mode);
                } catch (Exception e) {
                    js("window.onExportErr&&onExportErr(" + q(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }

        /** Mitschnitt als Textdatei teilen oder speichern. */
        @JavascriptInterface public void exportText(String name, String text, String mode) {
            try {
                File f = new File(ShareProvider.dir(MainActivity.this), safe(name));
                try (OutputStream out = new FileOutputStream(f)) { out.write(text.getBytes(StandardCharsets.UTF_8)); }
                deliver(f, "text/plain", mode);
            } catch (Exception e) {
                js("window.onExportErr&&onExportErr(" + q(String.valueOf(e.getMessage())) + ")");
            }
        }

        // --- Allgemein
        @JavascriptInterface public void appSettings() {
            try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public boolean canOverlay() { return Settings.canDrawOverlays(MainActivity.this); }

        @JavascriptInterface public void allowOverlay() {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public boolean canInstall() { return getPackageManager().canRequestPackageInstalls(); }

        @JavascriptInterface public void allowInstall() {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
        }

        @JavascriptInterface public void openUrl(String u) { openUrlNow(u); }

        @JavascriptInterface public boolean moveSent() { return Umzug.sent(MainActivity.this); }

        @JavascriptInterface public void setMoveSent(boolean on) { Umzug.setSent(MainActivity.this, on); }

        @JavascriptInterface public boolean mail(String to, String subject, String body) {
            try {
                startActivity(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:" + to + "?subject=" + Uri.encode(subject) + "&body=" + Uri.encode(body))));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface public void share(String title, String text) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_SUBJECT, title);
            i.putExtra(Intent.EXTRA_TEXT, text);
            h.post(() -> startActivity(Intent.createChooser(i, title)));
        }

        @JavascriptInterface public void installUpdate(final String url) {
            new Thread(() -> {
                try {
                    File f = new File(getCacheDir(), "update.apk");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(true);
                    c.setConnectTimeout(10000);
                    c.setReadTimeout(30000);
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400) {
                        c = (HttpURLConnection) new URL(c.getHeaderField("Location")).openConnection();
                    }
                    long total = c.getContentLengthLong();
                    long done = 0;
                    int last = -1;
                    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                            done += n;
                            if (total > 0) {
                                int pc = (int) (done * 100 / total);
                                if (pc != last) { last = pc; js("window.onUpdProgress&&onUpdProgress(" + pc + ")"); }
                            }
                        }
                    }
                    PackageInstaller pi = getPackageManager().getPackageInstaller();
                    PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                    if (Build.VERSION.SDK_INT >= 31) sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                    int id = pi.createSession(sp);
                    try (PackageInstaller.Session s = pi.openSession(id)) {
                        try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("boardwerk.apk", 0, f.length())) {
                            copy(in, out);
                            s.fsync(out);
                        }
                        PendingIntent pend = PendingIntent.getBroadcast(MainActivity.this, id,
                                new Intent(MainActivity.this, InstallReceiver.class),
                                PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
                        js("window.onUpdProgress&&onUpdProgress(101)");
                        s.commit(pend.getIntentSender());
                    }
                } catch (Exception e) {
                    js("window.onUpdError&&onUpdError(" + q(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }
    }
}
