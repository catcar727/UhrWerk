package app.uhrwerk;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Set;

/** Sucht per mDNS nach Geräten mit „Debugging über WLAN“ (Kopplung und Verbindung). */
public class Finder {
    public interface Listener { void found(String kind, String name, String host, int port); }

    public static final String PAIR = "_adb-tls-pairing._tcp";
    public static final String CONNECT = "_adb-tls-connect._tcp";

    private final NsdManager nsd;
    private final WifiManager.MulticastLock lock;
    private final Listener listener;
    private final ArrayDeque<NsdServiceInfo> queue = new ArrayDeque<>();
    private final Set<String> seen = new HashSet<>();
    private boolean resolving = false, running = false;
    private NsdManager.DiscoveryListener dPair, dConn;

    public Finder(Context c, Listener l) {
        nsd = c.getSystemService(NsdManager.class);
        WifiManager wm = c.getApplicationContext().getSystemService(WifiManager.class);
        lock = wm.createMulticastLock("uhrwerk");
        lock.setReferenceCounted(false);
        listener = l;
    }

    public synchronized void start() {
        if (running) return;
        running = true;
        seen.clear();
        try { lock.acquire(); } catch (Exception ignored) {}
        dPair = disc();
        dConn = disc();
        try { nsd.discoverServices(PAIR, NsdManager.PROTOCOL_DNS_SD, dPair); } catch (Exception ignored) {}
        try { nsd.discoverServices(CONNECT, NsdManager.PROTOCOL_DNS_SD, dConn); } catch (Exception ignored) {}
    }

    public synchronized void stop() {
        if (!running) return;
        running = false;
        try { nsd.stopServiceDiscovery(dPair); } catch (Exception ignored) {}
        try { nsd.stopServiceDiscovery(dConn); } catch (Exception ignored) {}
        try { lock.release(); } catch (Exception ignored) {}
        queue.clear();
    }

    private NsdManager.DiscoveryListener disc() {
        return new NsdManager.DiscoveryListener() {
            @Override public void onStartDiscoveryFailed(String t, int e) {}
            @Override public void onStopDiscoveryFailed(String t, int e) {}
            @Override public void onDiscoveryStarted(String t) {}
            @Override public void onDiscoveryStopped(String t) {}
            @Override public void onServiceLost(NsdServiceInfo s) {}
            @Override public void onServiceFound(NsdServiceInfo s) {
                synchronized (Finder.this) {
                    String k = s.getServiceType() + "|" + s.getServiceName();
                    if (!seen.add(k)) return;
                    queue.add(s);
                    next();
                }
            }
        };
    }

    @SuppressWarnings("deprecation")
    private synchronized void next() {
        if (resolving || queue.isEmpty() || !running) return;
        resolving = true;
        NsdServiceInfo s = queue.poll();
        try {
            nsd.resolveService(s, new NsdManager.ResolveListener() {
                @Override public void onResolveFailed(NsdServiceInfo i, int e) { done(); }
                @Override public void onServiceResolved(NsdServiceInfo i) {
                    InetAddress a = i.getHost();
                    if (a != null) {
                        String host = a instanceof Inet4Address || !a.getHostAddress().contains("%") ? a.getHostAddress() : a.getHostAddress().replaceAll("%.*", "");
                        String type = i.getServiceType() == null ? "" : i.getServiceType();
                        listener.found(type.contains("pairing") ? "pair" : "connect", i.getServiceName(), host, i.getPort());
                    }
                    done();
                }
            });
        } catch (Exception e) {
            resolving = false;
            next();
        }
    }

    private synchronized void done() {
        resolving = false;
        next();
    }
}
