package com.promptgate.deck;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.SystemClock;
import android.provider.Settings;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Asks the PC every few seconds whether it is there. When the cable is in and the PC stays silent, it switches
 * USB debugging off and on: to the PC that looks like the plug being pulled and put back, so nobody has to.
 * It can only do so after the PC has granted WRITE_SECURE_SETTINGS over the cable ("selfReplug" in the deck's
 * config.json); without the grant it just watches. It leaves a tablet alone whose Developer options are off.
 */
final class Link implements Runnable {
    static final long CHECK_MS = 10000;
    static final long OFF_MS = 2000;
    private static final String FLAG = "adb_off";   // set on disk while debugging is switched off by us
    private static final String ADB = Settings.Global.ADB_ENABLED;

    private final Context app;
    private final SharedPreferences prefs;
    private volatile String url;
    private volatile boolean stop = false;

    Link(Context c, SharedPreferences p, String u) { app = c.getApplicationContext(); prefs = p; url = u; }

    void address(String u) { url = u; }
    void end() { stop = true; }

    @Override public void run() {
        long since = SystemClock.elapsedRealtime();
        int tries = 0;
        while (!stop) {
            // First of all: if the app was killed between "off" and "on", switch debugging back on.
            if (prefs.getBoolean(FLAG, false)) on();
            try { Thread.sleep(CHECK_MS); } catch (InterruptedException e) { continue; }
            long now = SystemClock.elapsedRealtime();
            boolean host = host();
            if (answers() || !(host || usbPower())) { since = now; tries = 0; continue; }
            if (now - since < Guard.replugWait(tries, host) || !allowed()) continue;
            tries++;
            off();
            since = SystemClock.elapsedRealtime();
        }
    }

    private boolean allowed() {
        return app.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) == PackageManager.PERMISSION_GRANTED
            && Settings.Global.getInt(app.getContentResolver(), Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1;
    }

    private void off() {
        if (!prefs.edit().putBoolean(FLAG, true).commit()) return; // no note on disk, no switching off
        try {
            Settings.Global.putInt(app.getContentResolver(), ADB, 0);
            Thread.sleep(OFF_MS);
        } catch (InterruptedException e) { /* ending: switch it on below */
        } catch (RuntimeException e) { /* the vendor refuses: nothing was switched off */
        }
        on();
    }

    /** The note is only taken away once Android accepted "on"; otherwise the next round tries again. */
    private void on() {
        try {
            if (Settings.Global.putInt(app.getContentResolver(), ADB, 1)) prefs.edit().remove(FLAG).commit();
        } catch (RuntimeException e) {
            if (!allowed()) prefs.edit().remove(FLAG).commit(); // grant taken away meanwhile: not ours to switch
        }
    }

    /** A computer has set up the USB connection (not merely power on the cable). */
    private boolean host() {
        Intent i = app.registerReceiver(null, new IntentFilter("android.hardware.usb.action.USB_STATE"));
        return i != null && i.getBooleanExtra("configured", false);
    }

    private boolean usbPower() {
        Intent i = app.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return i != null && i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) == BatteryManager.BATTERY_PLUGGED_USB;
    }

    private boolean answers() {
        HttpURLConnection c = null;
        try {
            Uri u = Uri.parse(url);
            c = (HttpURLConnection) new URL("http://127.0.0.1:" + (u.getPort() > 0 ? u.getPort() : 80) + "/api/ping").openConnection();
            c.setConnectTimeout(3000);
            c.setReadTimeout(5000);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return false;
            InputStream in = c.getInputStream();
            byte[] b = new byte[256];
            int n = in.read(b);
            in.close();
            return n > 0 && new String(b, 0, n, "UTF-8").contains("promptgate-deck");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
