package app.uhrwerk;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.FeatureInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.view.WindowInsets;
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
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.Enumeration;
import java.io.ByteArrayOutputStream;

import io.github.muntashirakon.adb.AdbPairingRequiredException;

public class MainActivity extends Activity {
    private static final int REQ_PICK = 21;
    private WebView web;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final ExecutorService adb = Executors.newSingleThreadExecutor();
    private boolean ready = false;
    private Finder finder;
    private File apkFile;          // ausgewählte / geteilte APK
    private String apkJson = null; // Infos dazu, für die Oberfläche
    private byte[] lastShot;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Umzug.schedule(this);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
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
                if (apkJson != null) js("window.onApk&&onApk(" + apkJson + ")");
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
        finder = new Finder(this, (kind, name, host, port) -> {
            if (isOwnAddress(host)) return;
            js("window.onFound&&onFound(" + q(kind) + "," + q(name) + "," + q(host) + "," + port + ")");
        });
        handleShare(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        handleShare(i);
    }

    @Override
    protected void onDestroy() {
        try { finder.stop(); } catch (Exception ignored) {}
        super.onDestroy();
    }

    private void pushInsets(WindowInsets ins) {
        if (ins == null || !ready) return;
        float d = getResources().getDisplayMetrics().density;
        int top, bot;
        android.graphics.Insets i = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        android.graphics.Insets ime = ins.getInsets(WindowInsets.Type.ime());
        top = i.top;
        bot = Math.max(i.bottom, ime.bottom);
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
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (ready) js("window.onResume&&onResume()");
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_PICK && res == RESULT_OK && data != null && data.getData() != null) loadApk(data.getData());
    }

    private void openUrlNow(String u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) {
        }
    }

    private static boolean isOwnAddress(String host) {
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces()))
                for (InetAddress a : Collections.list(ni.getInetAddresses()))
                    if (host.equals(a.getHostAddress()) || host.equals(a.getHostAddress().replaceAll("%.*", ""))) return true;
        } catch (Exception ignored) {}
        return false;
    }

    // ------------------------------------------------------------------ APK übernehmen
    @SuppressWarnings("deprecation")
    private void handleShare(Intent i) {
        if (i == null) return;
        Uri u = null;
        if (Intent.ACTION_SEND.equals(i.getAction())) u = i.getParcelableExtra(Intent.EXTRA_STREAM);
        else if (Intent.ACTION_VIEW.equals(i.getAction())) u = i.getData();
        if (u != null) loadApk(u);
    }

    private void loadApk(Uri u) {
        new Thread(() -> {
            try {
                String name = "app.apk";
                try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
                } catch (Exception ignored) {}
                File f = new File(getCacheDir(), "watch.apk");
                try (InputStream in = getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(f)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                parseApk(f, name);
            } catch (Exception e) {
                js("window.onApkError&&onApkError(" + q(String.valueOf(e.getMessage())) + ")");
            }
        }).start();
    }


    private void parseApk(File f, String name) throws Exception {
        apkFile = f;
        JSONObject o = new JSONObject();
        o.put("file", name);
        o.put("size", f.length());
        PackageManager pm = getPackageManager();
        PackageInfo pi = pm.getPackageArchiveInfo(f.getPath(), PackageManager.GET_CONFIGURATIONS);
        boolean face = false, wear = false;
        try (ZipFile z = new ZipFile(f)) {
            face = z.getEntry("res/raw/watchface.xml") != null || z.getEntry("res/xml/watch_face_info.xml") != null;
        } catch (Exception ignored) {}
        if (pi != null) {
            pi.applicationInfo.sourceDir = f.getPath();
            pi.applicationInfo.publicSourceDir = f.getPath();
            o.put("label", String.valueOf(pi.applicationInfo.loadLabel(pm)));
            o.put("pkg", pi.packageName);
            o.put("ver", pi.versionName == null ? "" : pi.versionName);
            o.put("min", pi.applicationInfo.minSdkVersion);
            if (pi.reqFeatures != null)
                for (FeatureInfo fi : pi.reqFeatures) if ("android.hardware.type.watch".equals(fi.name)) wear = true;
            o.put("ok", true);
        } else {
            o.put("ok", false);
        }
        o.put("face", face);
        o.put("wear", wear || face);
        apkJson = o.toString();
        if (ready) js("window.onApk&&onApk(" + apkJson + ")");
    }

    // ------------------------------------------------------------------ Vorschaubilder (1.3)
    /** Holt die APK einer App von der Uhr und liest Name + Vorschaubild (Zifferblatt) bzw. Symbol. */
    private JSONObject thumbFor(Watch w, String pkg, String vc) throws Exception {
        File dir = new File(getCacheDir(), "thumbs");
        dir.mkdirs();
        String key = pkg.replaceAll("[^A-Za-z0-9._]", "") + "_" + vc.replaceAll("[^0-9]", "");
        File png = new File(dir, key + ".png"), meta = new File(dir, key + ".json");
        if (png.exists() && meta.exists()) {
            JSONObject o = new JSONObject(new String(java.nio.file.Files.readAllBytes(meta.toPath()), "UTF-8"));
            o.put("img", "file://" + png.getAbsolutePath());
            return o;
        }
        String path = "";
        for (String l : w.shell("pm path " + pkg.replaceAll("[^A-Za-z0-9._]", "")).split("\n")) {
            l = l.trim();
            if (l.startsWith("package:") && (path.isEmpty() || l.endsWith("base.apk"))) path = l.substring(8);
        }
        if (path.isEmpty()) throw new Exception("kein Pfad");
        String size = w.shell("stat -c %s " + path).trim();
        long sz = 0;
        try { sz = Long.parseLong(size); } catch (Exception ignored) {}
        if (sz > 60L * 1024 * 1024) throw new Exception("zu groß");
        byte[] data = w.execBytes("cat " + path, 64 << 20);
        File apk = new File(getCacheDir(), "thumb.apk");
        try (OutputStream o = new FileOutputStream(apk)) { o.write(data); }
        String label = "";
        boolean face = false;
        Bitmap bmp = null;
        try (ZipFile z = new ZipFile(apk)) {
            face = z.getEntry("res/raw/watchface.xml") != null || z.getEntry("res/xml/watch_face_info.xml") != null;
            ZipEntry best = null;
            Enumeration<? extends ZipEntry> en = z.entries();
            while (en.hasMoreElements()) {
                ZipEntry e = en.nextElement();
                String n = e.getName().toLowerCase();
                if (n.startsWith("res/") && n.contains("preview") && (n.endsWith(".png") || n.endsWith(".webp") || n.endsWith(".jpg"))) {
                    if (best == null || e.getSize() > best.getSize()) best = e;
                }
            }
            if (best != null) {
                try (InputStream in = z.getInputStream(best)) { bmp = BitmapFactory.decodeStream(in); }
                face = true;
            }
        } catch (Exception ignored) {}
        PackageManager pm = getPackageManager();
        PackageInfo pi = pm.getPackageArchiveInfo(apk.getPath(), 0);
        if (pi != null && pi.applicationInfo != null) {
            pi.applicationInfo.sourceDir = apk.getPath();
            pi.applicationInfo.publicSourceDir = apk.getPath();
            try { label = String.valueOf(pi.applicationInfo.loadLabel(pm)); } catch (Exception ignored) {}
            if (bmp == null) {
                try {
                    Drawable d = pi.applicationInfo.loadIcon(pm);
                    int s = 160;
                    bmp = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
                    Canvas c = new Canvas(bmp);
                    d.setBounds(0, 0, s, s);
                    d.draw(c);
                } catch (Exception ignored) {}
            }
        }
        apk.delete();
        if (bmp != null) {
            int s = 180;
            Bitmap sc = Bitmap.createScaledBitmap(bmp, s, s * bmp.getHeight() / Math.max(1, bmp.getWidth()), true);
            try (OutputStream o = new FileOutputStream(png)) { sc.compress(Bitmap.CompressFormat.PNG, 92, o); }
        }
        JSONObject o = new JSONObject();
        o.put("label", label);
        o.put("face", face);
        try (OutputStream out = new FileOutputStream(meta)) { out.write(o.toString().getBytes("UTF-8")); }
        if (png.exists()) o.put("img", "file://" + png.getAbsolutePath());
        return o;
    }

    // ------------------------------------------------------------------ Uhr
    private Watch watch() throws Exception { return Watch.get(this); }

    private static String friendly(Throwable e) {
        String m = String.valueOf(e.getMessage());
        if (e instanceof AdbPairingRequiredException) return "Die Uhr kennt dieses Handy noch nicht. Bitte neu koppeln.";
        if (m.contains("ECONNREFUSED") || m.contains("refused")) return "Die Uhr antwortet auf diesem Port nicht. Ist „Debugging über WLAN“ noch an?";
        if (m.contains("EHOSTUNREACH") || m.contains("ENETUNREACH") || m.contains("No route")) return "Die Uhr ist nicht erreichbar. Sind Handy und Uhr im selben WLAN?";
        if (m.contains("timed out") || m.contains("Timeout") || m.contains("ETIMEDOUT")) return "Zeitüberschreitung – die Uhr ist vielleicht im Ruhemodus. Display antippen und nochmal versuchen.";
        if (m.contains("Noch keine Uhr")) return m;
        return m;
    }

    private JSONObject state() {
        JSONObject o = new JSONObject();
        try {
            Watch w = watch();
            o.put("paired", w.paired());
            o.put("host", w.host());
            o.put("port", w.port());
            o.put("name", w.name());
            o.put("connected", w.isConnected());
        } catch (Exception e) {
            try { o.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) {}
        }
        return o;
    }

    private JSONObject readInfo(Watch w) throws Exception {
        String sep = "@@";
        String out = w.shell("getprop ro.product.model; echo " + sep + "; getprop ro.build.version.release; echo " + sep
                + "; getprop ro.build.version.sdk; echo " + sep + "; dumpsys battery | grep -m1 level; echo " + sep
                + "; df /data | tail -1; echo " + sep + "; getprop ro.product.name");
        String[] p = out.split(sep);
        JSONObject o = new JSONObject();
        o.put("model", p.length > 0 ? p[0].trim() : "");
        o.put("release", p.length > 1 ? p[1].trim() : "");
        o.put("sdk", p.length > 2 ? p[2].trim() : "");
        o.put("battery", p.length > 3 ? p[3].replaceAll("[^0-9]", "") : "");
        if (p.length > 4) {
            String[] d = p[4].trim().split("\\s+");
            // Filesystem 1K-blocks Used Available Use% Mounted
            if (d.length >= 4) {
                try {
                    o.put("total", Long.parseLong(d[1]) * 1024);
                    o.put("free", Long.parseLong(d[3]) * 1024);
                } catch (Exception ignored) {}
            }
        }
        o.put("product", p.length > 5 ? p[5].trim() : "");
        String model = o.optString("model");
        if (!model.isEmpty()) w.rememberName(niceModel(model));
        o.put("nice", w.name());
        return o;
    }

    private static String niceModel(String m) {
        String u = m.toUpperCase();
        if (u.startsWith("SM-R92") ) return "Galaxy Watch5 Pro";
        if (u.startsWith("SM-R90") || u.startsWith("SM-R91")) return "Galaxy Watch5";
        if (u.startsWith("SM-R86") || u.startsWith("SM-R87") || u.startsWith("SM-R88") || u.startsWith("SM-R89")) return "Galaxy Watch4";
        if (u.startsWith("SM-R93") || u.startsWith("SM-R94") || u.startsWith("SM-R95") || u.startsWith("SM-R96")) return "Galaxy Watch6";
        if (u.startsWith("SM-L3") ) return "Galaxy Watch7";
        if (u.startsWith("SM-L7")) return "Galaxy Watch Ultra";
        if (u.startsWith("SM-L5")) return "Galaxy Watch8";
        return m;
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
            String v = getSharedPreferences("uhrwerk", MODE_PRIVATE).getString("updatedTo", "");
            getSharedPreferences("uhrwerk", MODE_PRIVATE).edit().remove("updatedTo").apply();
            return v;
        }

        @JavascriptInterface public String state() { return MainActivity.this.state().toString(); }

        @JavascriptInterface public void scan(boolean on) {
            h.post(() -> { if (on) finder.start(); else finder.stop(); });
        }

        @JavascriptInterface public void pair(String host, int pport, String code) {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    boolean ok = w.pair(host.trim(), pport, code.trim());
                    if (!ok) throw new Exception("Kopplung fehlgeschlagen. Code und Port prüfen.");
                    getSharedPreferences("uhrwerk", MODE_PRIVATE).edit().putString("host", host.trim()).putBoolean("paired", true).apply();
                    js("window.onPair&&onPair(true,'')");
                } catch (Throwable e) {
                    String m = String.valueOf(e.getMessage());
                    if (m.contains("BAD_RECORD_MAC") || m.contains("spake") || m.contains("handshake") || m.contains("Unable to"))
                        m = "Kopplung abgelehnt – meist ist der Code falsch oder abgelaufen. Neuen Code auf der Uhr anzeigen lassen.";
                    else m = friendly(e);
                    js("window.onPair&&onPair(false," + q(m) + ")");
                }
            });
        }

        /** host leer / port 0 = gespeicherte Werte. */
        @JavascriptInterface public void connect(String host, int port) {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    boolean ok = w.open(host, port);
                    if (!ok) throw new Exception("Verbindung fehlgeschlagen.");
                    JSONObject info = readInfo(w);
                    js("window.onConnect&&onConnect(true,''," + info + ")");
                } catch (Throwable e) {
                    js("window.onConnect&&onConnect(false," + q(friendly(e)) + ",null)");
                }
            });
        }

        @JavascriptInterface public void disconnect() {
            adb.execute(() -> {
                try { watch().disconnect(); } catch (Throwable ignored) {}
                js("window.onState&&onState()");
            });
        }

        @JavascriptInterface public void forget() {
            adb.execute(() -> {
                try { watch().forget(); } catch (Throwable ignored) {}
                js("window.onState&&onState()");
            });
        }

        @JavascriptInterface public void info() {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    js("window.onInfo&&onInfo(" + readInfo(w) + ")");
                } catch (Throwable e) {
                    js("window.onInfo&&onInfo(null," + q(friendly(e)) + ")");
                }
            });
        }

        @JavascriptInterface public void pickApk() {
            h.post(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/vnd.android.package-archive", "application/octet-stream"});
                try { startActivityForResult(i, REQ_PICK); } catch (Exception e) { js("window.onApkError&&onApkError('Dateiauswahl nicht verfügbar')"); }
            });
        }

        /** Zifferblatt/APK aus dem Katalog laden und wie eine geteilte APK bereitstellen. */
        @JavascriptInterface public void fetchApk(final String url, final String name) {
            new Thread(() -> {
                try {
                    File f = new File(getCacheDir(), "watch.apk");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(true);
                    c.setConnectTimeout(10000);
                    c.setReadTimeout(30000);
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400) c = (HttpURLConnection) new URL(c.getHeaderField("Location")).openConnection();
                    if (c.getResponseCode() != 200) throw new Exception("Download fehlgeschlagen (HTTP " + c.getResponseCode() + ")");
                    try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    }
                    parseApk(f, name);
                } catch (Exception e) {
                    js("window.onApkError&&onApkError(" + q(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }

        @JavascriptInterface public String apk() { return apkJson == null ? "" : apkJson; }

        @JavascriptInterface public void clearApk() { apkJson = null; apkFile = null; }

        @JavascriptInterface public void install() {
            final File f = apkFile;
            if (f == null || !f.exists()) { js("window.onInstDone&&onInstDone(false,'Keine APK ausgewählt')"); return; }
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    String out = w.install(f, pc -> js("window.onInstProg&&onInstProg(" + pc + ")"));
                    boolean ok = out.contains("Success");
                    js("window.onInstDone&&onInstDone(" + ok + "," + q(out) + ")");
                } catch (Throwable e) {
                    js("window.onInstDone&&onInstDone(false," + q(friendly(e)) + ")");
                }
            });
        }

        @JavascriptInterface public void apps() {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    String out = w.shell("pm list packages -3 --show-versioncode");
                    String launch = "";
                    try { launch = w.shell("cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER"); } catch (Exception ignored) {}
                    Set<String> hasLauncher = new HashSet<>();
                    for (String l : launch.split("\n")) {
                        l = l.trim();
                        int s = l.indexOf('/');
                        if (s > 0) hasLauncher.add(l.substring(0, s));
                    }
                    JSONArray a = new JSONArray();
                    for (String l : out.split("\n")) {
                        l = l.trim();
                        if (!l.startsWith("package:")) continue;
                        String rest = l.substring(8);
                        String pkg = rest, vc = "";
                        int i = rest.indexOf(" versionCode:");
                        if (i > 0) { pkg = rest.substring(0, i); vc = rest.substring(i + 13).trim(); }
                        JSONObject o = new JSONObject();
                        o.put("p", pkg);
                        o.put("v", vc);
                        o.put("l", hasLauncher.contains(pkg));
                        a.put(o);
                    }
                    js("window.onApps&&onApps(" + a + ")");
                } catch (Throwable e) {
                    js("window.onApps&&onApps(null," + q(friendly(e)) + ")");
                }
            });
        }

        @JavascriptInterface public void thumb(String pkg, String vc) {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    js("window.onThumb&&onThumb(" + q(pkg) + "," + thumbFor(w, pkg, vc) + ")");
                } catch (Throwable e) {
                    js("window.onThumb&&onThumb(" + q(pkg) + ",null)");
                }
            });
        }

        @JavascriptInterface public void appDetail(String pkg) {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    String out = w.shell("dumpsys package " + pkg.replaceAll("[^A-Za-z0-9._]", "") + " | grep -m3 -E 'versionName|firstInstallTime|lastUpdateTime'");
                    js("window.onAppDetail&&onAppDetail(" + q(pkg) + "," + q(out) + ")");
                } catch (Throwable e) {
                    js("window.onAppDetail&&onAppDetail(" + q(pkg) + ",'')");
                }
            });
        }

        @JavascriptInterface public void launch(String pkg) {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    w.shell("monkey -p " + pkg.replaceAll("[^A-Za-z0-9._]", "") + " -c android.intent.category.LAUNCHER 1");
                    js("window.toast&&toast('Auf der Uhr geöffnet')");
                } catch (Throwable e) {
                    js("window.toast&&toast(" + q(friendly(e)) + ")");
                }
            });
        }

        @JavascriptInterface public void uninstall(String pkg) {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    String out = w.shell("pm uninstall " + pkg.replaceAll("[^A-Za-z0-9._]", ""));
                    js("window.onUninst&&onUninst(" + q(pkg) + "," + out.contains("Success") + "," + q(out) + ")");
                } catch (Throwable e) {
                    js("window.onUninst&&onUninst(" + q(pkg) + ",false," + q(friendly(e)) + ")");
                }
            });
        }

        @JavascriptInterface public void screenshot() {
            adb.execute(() -> {
                try {
                    Watch w = watch();
                    if (!w.isConnected()) w.open(null, 0);
                    byte[] png = w.execBytes("screencap -p", 16 << 20);
                    if (png.length < 100) throw new Exception("Kein Bild erhalten");
                    lastShot = png;
                    js("window.onShot&&onShot(" + q(Base64.encodeToString(png, Base64.NO_WRAP)) + ")");
                } catch (Throwable e) {
                    js("window.onShot&&onShot(null," + q(friendly(e)) + ")");
                }
            });
        }

        @JavascriptInterface public boolean saveShot() {
            if (lastShot == null) return false;
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Images.Media.DISPLAY_NAME, "Uhr_" + System.currentTimeMillis() + ".png");
                v.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                v.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/UhrWerk");
                Uri u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(lastShot); }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface public void openDevSettings() {
            try { startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS)); } catch (Exception ignored) {}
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
            startActivity(Intent.createChooser(i, title));
        }

        @JavascriptInterface public boolean canOverlay() { return Settings.canDrawOverlays(MainActivity.this); }

        @JavascriptInterface public void allowOverlay() {
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface public boolean canInstall() { return getPackageManager().canRequestPackageInstalls(); }

        @JavascriptInterface public void allowInstall() {
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface public boolean notifAllowed() {
            return Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface public void requestNotif() {
            if (Build.VERSION.SDK_INT >= 33) h.post(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 12));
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
                        try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("uhrwerk.apk", 0, f.length())) {
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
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
