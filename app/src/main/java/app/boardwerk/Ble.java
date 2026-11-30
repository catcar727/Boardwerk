package app.boardwerk;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.util.SparseArray;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.UUID;

/**
 * Bluetooth-LE-Verbindung zum Board.
 * Ab 1.1 kann BoardWerk Befehle schreiben (Robway-Protokoll, Logik in app.js).
 * Geschrieben wird nur, was die Oberfläche ausdrücklich über write() schickt.
 */
@SuppressLint("MissingPermission")
public class Ble {
    public interface Out {
        void emit(String fn, String json);
    }

    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private final Context ctx;
    private final Out out;
    private final Handler h = new Handler(Looper.getMainLooper());
    private BluetoothAdapter ad;
    private BluetoothLeScanner scanner;
    private BluetoothGatt gatt;
    private boolean scanning = false;
    private int mtu = 23;
    private String devName = "", devAddr = "";

    // GATT-Vorgänge nacheinander abarbeiten (Android erlaubt immer nur einen gleichzeitig)
    private final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    private boolean busy = false;
    private final Runnable opTimeout = this::next;
    private final Runnable scanStop = this::stopScan;

    public Ble(Context c, Out o) {
        ctx = c.getApplicationContext();
        out = o;
        BluetoothManager bm = ctx.getSystemService(BluetoothManager.class);
        ad = bm == null ? null : bm.getAdapter();
    }

    public boolean available() { return ad != null; }

    public boolean enabled() { return ad != null && ad.isEnabled(); }

    public boolean connected() { return gatt != null; }

    // ------------------------------------------------------------------ Suche
    private final ScanCallback scanCb = new ScanCallback() {
        @Override
        public void onScanResult(int type, ScanResult r) { report(r); }

        @Override
        public void onBatchScanResults(java.util.List<ScanResult> rs) { for (ScanResult r : rs) report(r); }

        @Override
        public void onScanFailed(int code) {
            scanning = false;
            out.emit("onScanState", "{\"on\":false,\"err\":" + code + "}");
        }
    };

    private void report(ScanResult r) {
        try {
            BluetoothDevice d = r.getDevice();
            ScanRecord rec = r.getScanRecord();
            String name = null;
            try { name = d.getName(); } catch (Exception ignored) {}
            if ((name == null || name.isEmpty()) && rec != null) name = rec.getDeviceName();
            JSONObject o = new JSONObject();
            o.put("a", d.getAddress());
            o.put("n", name == null ? "" : name);
            o.put("r", r.getRssi());
            if (rec != null) {
                JSONArray su = new JSONArray();
                if (rec.getServiceUuids() != null) for (ParcelUuid u : rec.getServiceUuids()) su.put(u.toString());
                o.put("s", su);
                SparseArray<byte[]> m = rec.getManufacturerSpecificData();
                if (m != null && m.size() > 0) {
                    o.put("mi", m.keyAt(0));
                    o.put("md", hex(m.valueAt(0)));
                }
                byte[] raw = rec.getBytes();
                if (raw != null) o.put("raw", hex(raw));
            }
            out.emit("onScan", o.toString());
        } catch (Exception ignored) {}
    }

    public String startScan() {
        if (ad == null) return "nobt";
        if (!ad.isEnabled()) return "off";
        scanner = ad.getBluetoothLeScanner();
        if (scanner == null) return "off";
        try {
            ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
            scanner.startScan(null, st, scanCb);
            scanning = true;
            out.emit("onScanState", "{\"on\":true}");
            h.removeCallbacks(scanStop);
            h.postDelayed(scanStop, 20000);
            return "ok";
        } catch (SecurityException e) {
            return "perm";
        }
    }

    public void stopScan() {
        h.removeCallbacks(scanStop);
        if (scanner != null && scanning) {
            try { scanner.stopScan(scanCb); } catch (Exception ignored) {}
        }
        scanning = false;
        out.emit("onScanState", "{\"on\":false}");
    }

    // ------------------------------------------------------------------ Verbindung
    public String connect(String addr) {
        if (ad == null || !ad.isEnabled()) return "off";
        stopScan();
        disconnect();
        try {
            BluetoothDevice d = ad.getRemoteDevice(addr);
            devAddr = addr;
            try { devName = d.getName(); } catch (Exception e) { devName = ""; }
            if (devName == null) devName = "";
            state("connecting", "");
            gatt = d.connectGatt(ctx, false, cb, BluetoothDevice.TRANSPORT_LE);
            return "ok";
        } catch (Exception e) {
            return "err:" + e.getMessage();
        }
    }

    public void disconnect() {
        queue.clear();
        busy = false;
        h.removeCallbacks(opTimeout);
        if (gatt != null) {
            try { gatt.disconnect(); } catch (Exception ignored) {}
            try { gatt.close(); } catch (Exception ignored) {}
            gatt = null;
            state("disconnected", "");
        }
    }

    /** Liest alle lesbaren Merkmale noch einmal (kein Schreiben). */
    public void readAll() {
        if (gatt == null) return;
        for (BluetoothGattService s : gatt.getServices())
            for (BluetoothGattCharacteristic c : s.getCharacteristics())
                if ((c.getProperties() & BluetoothGattCharacteristic.PROPERTY_READ) != 0) {
                    final BluetoothGattCharacteristic ch = c;
                    enqueue(() -> { if (gatt == null || !gatt.readCharacteristic(ch)) next(); });
                }
    }

    public void readRssi() {
        if (gatt != null) try { gatt.readRemoteRssi(); } catch (Exception ignored) {}
    }

    /** Schreibt Hex-Daten in 20-Byte-Stücken auf ein Merkmal. */
    @SuppressWarnings("deprecation")
    public boolean write(String charUuid, String hex) {
        if (gatt == null || hex == null || hex.length() < 2) return false;
        BluetoothGattCharacteristic target = null;
        UUID want;
        try { want = UUID.fromString(charUuid); } catch (Exception e) { return false; }
        for (BluetoothGattService s : gatt.getServices())
            for (BluetoothGattCharacteristic c : s.getCharacteristics())
                if (c.getUuid().equals(want)) target = c;
        if (target == null) return false;
        byte[] all = unhex(hex);
        final BluetoothGattCharacteristic ch = target;
        final int type = (ch.getProperties() & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0
                ? BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
        for (int i = 0; i < all.length; i += 20) {
            final byte[] part = java.util.Arrays.copyOfRange(all, i, Math.min(all.length, i + 20));
            enqueue(() -> {
                if (gatt == null) { next(); return; }
                boolean ok;
                if (Build.VERSION.SDK_INT >= 33) {
                    ok = gatt.writeCharacteristic(ch, part, type) == BluetoothGatt.GATT_SUCCESS;
                } else {
                    ch.setWriteType(type);
                    ch.setValue(part);
                    ok = gatt.writeCharacteristic(ch);
                }
                if (!ok) next();
            });
        }
        return true;
    }

    static byte[] unhex(String h) {
        int n = h.length() / 2;
        byte[] b = new byte[n];
        for (int i = 0; i < n; i++) b[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        return b;
    }

    private void state(String s, String extra) {
        try {
            JSONObject o = new JSONObject();
            o.put("s", s);
            o.put("n", devName);
            o.put("a", devAddr);
            o.put("mtu", mtu);
            if (!extra.isEmpty()) o.put("x", extra);
            out.emit("onConn", o.toString());
        } catch (Exception ignored) {}
    }

    private void enqueue(Runnable r) {
        queue.add(r);
        if (!busy) next();
    }

    private void next() {
        h.removeCallbacks(opTimeout);
        Runnable r = queue.poll();
        if (r == null) { busy = false; return; }
        busy = true;
        h.postDelayed(opTimeout, 3000);
        try { r.run(); } catch (Exception e) { h.post(this::next); }
    }

    private void done() { h.post(this::next); }

    private final BluetoothGattCallback cb = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int ns) {
            h.post(() -> {
                if (ns == BluetoothProfile.STATE_CONNECTED) {
                    state("connected", "");
                    h.postDelayed(() -> { if (gatt == g) g.discoverServices(); }, 150);
                } else if (ns == BluetoothProfile.STATE_DISCONNECTED) {
                    queue.clear();
                    busy = false;
                    try { g.close(); } catch (Exception ignored) {}
                    if (gatt == g) gatt = null;
                    state("disconnected", status == 0 ? "" : "Status " + status);
                }
            });
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int m, int status) {
            h.post(() -> {
                if (status == BluetoothGatt.GATT_SUCCESS) mtu = m;
                if (g.getServices().isEmpty()) g.discoverServices();
            });
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            h.post(() -> {
                if (gatt != g) return;
                JSONArray tree = new JSONArray();
                try {
                    for (BluetoothGattService s : g.getServices()) {
                        JSONObject so = new JSONObject();
                        so.put("u", s.getUuid().toString());
                        JSONArray chs = new JSONArray();
                        for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
                            JSONObject co = new JSONObject();
                            co.put("u", c.getUuid().toString());
                            co.put("p", c.getProperties());
                            JSONArray ds = new JSONArray();
                            for (BluetoothGattDescriptor d : c.getDescriptors()) ds.put(d.getUuid().toString());
                            co.put("d", ds);
                            chs.put(co);
                        }
                        so.put("c", chs);
                        tree.put(so);
                    }
                } catch (Exception ignored) {}
                out.emit("onGatt", tree.toString());
                state("ready", "");
                subscribeAll(g);
                readAll();
            });
        }

        // --- Benachrichtigungen (Android 13+: neue Signatur, ältere: alte)
        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] v) {
            pkt("n", c, v);
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            if (Build.VERSION.SDK_INT >= 33) return;
            pkt("n", c, c.getValue());
        }

        @Override
        public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] v, int status) {
            if (status == BluetoothGatt.GATT_SUCCESS) pkt("r", c, v);
            done();
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            if (Build.VERSION.SDK_INT >= 33) return;
            if (status == BluetoothGatt.GATT_SUCCESS) pkt("r", c, c.getValue());
            done();
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            try {
                JSONObject o = new JSONObject();
                o.put("u", d.getCharacteristic().getUuid().toString());
                o.put("ok", status == BluetoothGatt.GATT_SUCCESS);
                out.emit("onSub", o.toString());
            } catch (Exception ignored) {}
            done();
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            try {
                JSONObject o = new JSONObject();
                o.put("u", c.getUuid().toString());
                o.put("ok", status == BluetoothGatt.GATT_SUCCESS);
                out.emit("onTxDone", o.toString());
            } catch (Exception ignored) {}
            done();
        }

        @Override
        public void onReadRemoteRssi(BluetoothGatt g, int rssi, int status) {
            if (status == BluetoothGatt.GATT_SUCCESS) out.emit("onRssi", String.valueOf(rssi));
        }
    };

    @SuppressWarnings("deprecation")
    private void subscribeAll(BluetoothGatt g) {
        for (BluetoothGattService s : g.getServices()) {
            for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
                int p = c.getProperties();
                boolean notify = (p & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0;
                boolean indicate = (p & BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0;
                if (!notify && !indicate) continue;
                final BluetoothGattCharacteristic ch = c;
                final byte[] val = notify ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
                enqueue(() -> {
                    if (gatt == null) { next(); return; }
                    gatt.setCharacteristicNotification(ch, true);
                    BluetoothGattDescriptor d = ch.getDescriptor(CCCD);
                    if (d == null) { next(); return; }
                    boolean ok;
                    if (Build.VERSION.SDK_INT >= 33) {
                        ok = gatt.writeDescriptor(d, val) == BluetoothGatt.GATT_SUCCESS;
                    } else {
                        d.setValue(val);
                        ok = gatt.writeDescriptor(d);
                    }
                    if (!ok) next();
                });
            }
        }
    }

    private void pkt(String kind, BluetoothGattCharacteristic c, byte[] v) {
        if (v == null) return;
        try {
            JSONObject o = new JSONObject();
            o.put("k", kind);
            o.put("u", c.getUuid().toString());
            o.put("s", c.getService().getUuid().toString());
            o.put("v", hex(v));
            o.put("t", System.currentTimeMillis());
            out.emit("onPkt", o.toString());
        } catch (Exception ignored) {}
    }

    static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x & 0xff));
        return sb.toString();
    }
}
