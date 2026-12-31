package io.github.codewithsohaib.assay;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.SequenceInputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * One request for the page, made when the page starts to read it. The first line of what the page
 * reads is the status and the signature, the rest is the answer. Only two places can be asked:
 * Yahoo's price service, and a PC on the home network.
 */
final class Net extends InputStream {
    private static final String YAHOO = "https://query1.finance.yahoo.com/";
    private static final int PORT = 4180;
    /** Tests can put a stand-in in Yahoo's place. Never set in a released app. */
    static String standIn;

    private final Context app;
    private final String what;
    private InputStream in;
    private HttpURLConnection link;

    Net(Context app, String what) { this.app = app; this.what = what; }

    private static InputStream text(String s) { return new ByteArrayInputStream(s.getBytes(StandardCharsets.UTF_8)); }

    private InputStream ask() {
        try {
            JSONObject q = new JSONObject(what);
            String to = q.getString("url"), body = q.has("body") ? q.getString("body") : null;
            boolean yahoo = to.startsWith(YAHOO);
            URL url = new URL(yahoo && standIn != null ? standIn + to.substring(YAHOO.length() - 1) : to);
            InetAddress at = yahoo ? null : InetAddress.getByName(url.getHost());
            if (!yahoo && !("http".equals(url.getProtocol()) && home(at))) return text("0 -\n");
            Network wifi = at != null && at.isSiteLocalAddress() ? wifi(app) : null;
            int wait = Math.max(2, Math.min(90, q.optInt("wait", 25))) * 1000;
            link = (HttpURLConnection) (wifi != null ? wifi.openConnection(url, Proxy.NO_PROXY) : url.openConnection());
            link.setConnectTimeout(yahoo ? 15000 : Math.min(wait, 4000));
            link.setReadTimeout(wait);
            link.setInstanceFollowRedirects(false);
            link.setUseCaches(false);
            link.setRequestProperty("Accept", "application/json, text/plain, */*");
            if (yahoo) link.setRequestProperty("User-Agent", "Mozilla/5.0"); else link.setRequestProperty("Connection", "close");
            if (body != null) {
                byte[] b = body.getBytes(StandardCharsets.UTF_8);
                link.setRequestProperty("X-Sign", q.optString("sign"));
                link.setRequestProperty("Content-Type", "application/json");
                link.setDoOutput(true);
                link.setFixedLengthStreamingMode(b.length);
                try (OutputStream o = link.getOutputStream()) { o.write(b); }
            }
            int code = link.getResponseCode();
            String sign = link.getHeaderField("X-Sign");
            InputStream s = code >= 400 ? link.getErrorStream() : link.getInputStream();
            return new SequenceInputStream(text(code + " " + (sign != null && sign.matches("[0-9a-f]{64}") ? sign : "-") + "\n"), s != null ? s : text(""));
        } catch (Exception e) {
            return text("0 -\n");
        }
    }

    @Override public int read() throws IOException { byte[] b = new byte[1]; return read(b, 0, 1) < 0 ? -1 : b[0] & 255; }
    @Override public int read(byte[] b, int from, int n) throws IOException { if (in == null) in = ask(); return in.read(b, from, n); }
    /** Closing the answer, not the line, lets the next request to Yahoo reuse the connection. */
    @Override public void close() { try { if (in != null) in.close(); } catch (IOException e) { if (link != null) link.disconnect(); } }

    /** Addresses that exist only inside a home, an office or a private network such as Tailscale. */
    private static boolean home(InetAddress a) {
        byte[] b = a.getAddress();
        boolean shared = b.length == 4 && (b[0] & 255) == 100 && (b[1] & 255) >= 64 && (b[1] & 255) < 128;
        return a.isSiteLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress() || shared || (b.length == 16 && (b[0] & 254) == 252);
    }

    /** The home Wi-Fi even when the phone prefers mobile data, or null. */
    private static Network wifi(Context app) {
        ConnectivityManager m = app.getSystemService(ConnectivityManager.class);
        for (Network n : m.getAllNetworks()) {
            NetworkCapabilities k = m.getNetworkCapabilities(n);
            if (k != null && !k.hasTransport(NetworkCapabilities.TRANSPORT_VPN) && (k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || k.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return n;
        }
        return null;
    }

    /** Calls out on the home network and lists the PCs where Assay answers. Takes about two seconds. */
    static JSONArray find(Context app) {
        Map<String, JSONObject> got = new LinkedHashMap<>();
        try (DatagramSocket s = new DatagramSocket()) {
            Network wifi = wifi(app);
            if (wifi != null) wifi.bindSocket(s);
            s.setBroadcast(true);
            s.setSoTimeout(300);
            Set<InetAddress> all = new LinkedHashSet<>();
            for (NetworkInterface i : Collections.list(NetworkInterface.getNetworkInterfaces()))
                if (i.isUp() && !i.isLoopback()) for (InterfaceAddress a : i.getInterfaceAddresses()) if (a.getAddress() instanceof Inet4Address && a.getBroadcast() != null) all.add(a.getBroadcast());
            all.add(InetAddress.getByName("255.255.255.255"));
            byte[] call = "assay?".getBytes(StandardCharsets.US_ASCII);
            long end = System.currentTimeMillis() + 2400;
            for (int k = 0; System.currentTimeMillis() < end; k++) {
                if (k % 3 == 0) for (InetAddress a : all) try { s.send(new DatagramPacket(call, call.length, a, PORT)); } catch (IOException e) { /* no way out on this one */ }
                DatagramPacket p = new DatagramPacket(new byte[300], 300);
                try { s.receive(p); } catch (SocketTimeoutException e) { continue; }
                String[] w = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).split(" ", 3);
                if (w.length < 3 || !"assay".equals(w[0]) || !w[1].matches("\\d{2,5}") || !home(p.getAddress())) continue;
                String host = p.getAddress().getHostAddress();
                got.put(host + ":" + w[1], new JSONObject().put("host", host).put("port", Integer.parseInt(w[1])).put("name", w[2].length() > 60 ? w[2].substring(0, 60) : w[2]));
            }
        } catch (Exception e) { /* no network: an empty list */ }
        return new JSONArray(got.values());
    }
}
