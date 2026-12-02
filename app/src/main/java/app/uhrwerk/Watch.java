package app.uhrwerk;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.annotation.NonNull;

import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.cert.X509v3CertificateBuilder;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.bouncycastle.operator.ContentSigner;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.math.BigInteger;
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Date;
import java.util.concurrent.TimeUnit;

import io.github.muntashirakon.adb.AbsAdbConnectionManager;
import io.github.muntashirakon.adb.AdbStream;

/** ADB-Verbindung zur Uhr (Debugging über WLAN). Schlüssel bleibt dauerhaft in der App. */
public class Watch extends AbsAdbConnectionManager {
    private static Watch INSTANCE;
    private final PrivateKey key;
    private final Certificate cert;
    private final SharedPreferences prefs;

    public static synchronized Watch get(Context c) throws Exception {
        if (INSTANCE == null) INSTANCE = new Watch(c.getApplicationContext());
        return INSTANCE;
    }

    private Watch(Context c) throws Exception {
        prefs = c.getSharedPreferences("uhrwerk", Context.MODE_PRIVATE);
        setApi(Build.VERSION_CODES.R);
        setTimeout(12, TimeUnit.SECONDS);
        File kf = new File(c.getFilesDir(), "adb.key"), cf = new File(c.getFilesDir(), "adb.crt");
        if (kf.exists() && cf.exists()) {
            key = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(Files.readAllBytes(kf.toPath())));
            try (InputStream in = new FileInputStream(cf)) {
                cert = CertificateFactory.getInstance("X.509").generateCertificate(in);
            }
        } else {
            KeyPairGenerator g = KeyPairGenerator.getInstance("RSA");
            g.initialize(2048);
            KeyPair kp = g.generateKeyPair();
            BouncyCastleProvider bc = new BouncyCastleProvider();
            X500Name name = new X500Name("CN=UhrWerk");
            long now = System.currentTimeMillis();
            X509v3CertificateBuilder b = new JcaX509v3CertificateBuilder(name, BigInteger.valueOf(now),
                    new Date(now - 86400000L), new Date(now + 3650L * 86400000L), name, kp.getPublic());
            ContentSigner s = new JcaContentSignerBuilder("SHA256withRSA").setProvider(bc).build(kp.getPrivate());
            Certificate generated = new JcaX509CertificateConverter().setProvider(bc).getCertificate(b.build(s));
            // über die Standard-Fabrik neu einlesen, damit überall dieselbe Implementierung verwendet wird
            cert = CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(generated.getEncoded()));
            key = kp.getPrivate();
            try (OutputStream o = new FileOutputStream(kf)) { o.write(key.getEncoded()); }
            try (OutputStream o = new FileOutputStream(cf)) { o.write(cert.getEncoded()); }
        }
    }

    @NonNull @Override protected PrivateKey getPrivateKey() { return key; }
    @NonNull @Override protected Certificate getCertificate() { return cert; }
    @NonNull @Override protected String getDeviceName() { return "UhrWerk (" + Build.MODEL + ")"; }

    // ---------------------------------------------------------------- gespeicherte Uhr
    public String host() { return prefs.getString("host", ""); }
    public int port() { return prefs.getInt("port", 0); }
    public boolean paired() { return prefs.getBoolean("paired", false); }
    public String name() { return prefs.getString("name", ""); }

    public void remember(String host, int port) {
        prefs.edit().putString("host", host).putInt("port", port).putBoolean("paired", true).apply();
    }
    public void rememberName(String n) { prefs.edit().putString("name", n).apply(); }
    public void forget() {
        try { disconnect(); } catch (Exception ignored) {}
        prefs.edit().remove("host").remove("port").remove("paired").remove("name").apply();
    }

    /** Verbindet mit host:port (port 0 = gespeicherten nehmen). */
    public synchronized boolean open(String host, int port) throws Exception {
        if (host != null && host.trim().isEmpty()) host = null;
        if (isConnected()) {
            if (host == null || (host.equals(getHostAddress()) && (port == 0 || port == port()))) return true;
            disconnect();
        }
        if (host == null) host = host();
        if (port == 0) port = port();
        if (host.isEmpty() || port == 0) throw new IllegalStateException("Noch keine Uhr gespeichert");
        boolean ok = connect(host, port) || isConnected();
        if (ok) remember(host, port);
        return ok;
    }

    // ---------------------------------------------------------------- Befehle
    /** Shell-Befehl ausführen und die komplette Ausgabe zurückgeben. */
    public String shell(String cmd) throws Exception {
        try (AdbStream s = openStream("shell:" + cmd)) {
            return new String(drain(s, 4 << 20, 30000, null), "UTF-8").trim();
        }
    }

    /** Rohe Bytes eines exec-Befehls (z. B. screencap -p). */
    public byte[] execBytes(String cmd, int max) throws Exception {
        try (AdbStream s = openStream("exec:" + cmd)) {
            return drain(s, max, 45000, null);
        }
    }

    public interface Progress { void on(int percent); }

    /** APK per „cmd package install -S“ auf die Uhr streamen. Liefert die Ausgabe (z. B. „Success“). */
    public String install(File apk, Progress p) throws Exception {
        long size = apk.length();
        try (AdbStream s = openStream("exec:cmd package install -r -S " + size)) {
            OutputStream out = s.openOutputStream();
            try (InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[65536];
                long done = 0;
                int n, last = -1;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    done += n;
                    int pc = (int) (done * 100 / Math.max(1, size));
                    if (pc != last) { last = pc; p.on(pc); }
                }
                out.flush();
            }
            // Fertig, sobald „Success“ oder „Failure […]“ als ganze Zeile da ist
            String res = new String(drain(s, 1 << 16, 180000, t -> {
                String x = t.trim();
                return x.contains("Success") || (x.contains("Failure") && t.endsWith("\n")) || x.contains("Exception");
            }), "UTF-8").trim();
            if (res.isEmpty()) throw new Exception("Die Uhr hat nicht geantwortet. Prüfe auf der Uhr, ob die App installiert wurde.");
            return res;
        }
    }

    private interface Done { boolean check(String soFar); }

    /**
     * Liest alles bis zum Ende des Streams. Robuster als InputStream.read() der Bibliothek:
     * Die blockiert endlos, wenn die Uhr den Stream schließt, während noch Daten im Puffer liegen.
     */
    private static byte[] drain(AdbStream s, int max, long timeoutMs, Done done) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        InputStream in = s.openInputStream();
        byte[] buf = new byte[65536];
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end && bo.size() <= max) {
            int avail;
            try {
                if (s.isClosed()) break;
                avail = s.available();
            } catch (IOException e) {
                break; // Stream geschlossen = Ende
            }
            if (avail > 0) {
                int n;
                try {
                    n = in.read(buf, 0, Math.min(avail, buf.length));
                } catch (IOException e) {
                    break;
                }
                if (n < 0) break;
                bo.write(buf, 0, n);
                end = Math.max(end, System.currentTimeMillis() + 15000);
                if (done != null && done.check(bo.toString("UTF-8"))) break;
                continue;
            }
            if (pendingClose(s)) break; // Uhr hat geschlossen und alles ist gelesen
            Thread.sleep(25);
        }
        return bo.toByteArray();
    }

    private static boolean pendingClose(AdbStream s) {
        try {
            Field f = AdbStream.class.getDeclaredField("mPendingClose");
            f.setAccessible(true);
            return f.getBoolean(s);
        } catch (Throwable t) {
            return false;
        }
    }
}
