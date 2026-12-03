package com.promptgate.deck;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Full-screen window onto the PromptGate Deck served by the PC. The PC opens it over the USB cable
 * with the pairing key in the address; the address is remembered, so the launcher icon works alone.
 * While the PC is out of reach the screen says so and retries every 1.5 seconds.
 */
public class MainActivity extends Activity implements Runnable {
    private static final String PREFS = "deck";
    private static final String KEY_URL = "url";
    private static final String DEFAULT_URL = "http://127.0.0.1:7788/";
    static final long RETRY_MS = 1500;

    WebView web;
    String url;
    boolean failed = false;
    final Handler handler = new Handler(Looper.getMainLooper());
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0a0d12"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setLongClickable(false);
        web.setHapticFeedbackEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);          // pairing key, page and lite mode live in localStorage
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new DeckClient(this));
        setContentView(web);
        url = pick(getIntent());
        web.loadUrl(url);
        immersive();
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String next = pick(i);
        if (!next.equals(url)) { url = next; failed = false; web.loadUrl(url); } // new key: reload; same: leave it
        else if (failed) { handler.removeCallbacks(this); handler.post(this); } // cable just came back
    }

    /** Retry tick: the PC was out of reach, try the page again. */
    @Override public void run() {
        if (failed && web != null) { failed = false; web.loadUrl(url); }
    }

    /** The address from the intent (adb start) when it points at this PC, else the last one used. */
    private String pick(Intent i) {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        Uri d = i == null ? null : i.getData();
        if (d != null && isLocal(d)) {
            p.edit().putString(KEY_URL, d.toString()).apply();
            return d.toString();
        }
        return p.getString(KEY_URL, DEFAULT_URL);
    }

    static boolean isLocal(Uri u) {
        if (u == null || !"http".equals(u.getScheme())) return false;
        String h = u.getHost();
        return "127.0.0.1".equals(h) || "localhost".equals(h);
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); if (failed) handler.post(this); }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onDestroy() { handler.removeCallbacksAndMessages(null); if (web != null) web.destroy(); super.onDestroy(); }
    @Override public void onBackPressed() { moveTaskToBack(true); } // the deck has no history; Back goes home

    static final String WAITING = "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
        + "<body style='margin:0;height:100vh;display:grid;place-items:center;background:#0a0d12;color:#eceff4;font:16px sans-serif;text-align:center'>"
        + "<div><div style='font-size:22px;font-weight:600;margin-bottom:8px'>Đang chờ PC…</div>"
        + "<div style='color:#8b93a5'>Cắm cáp USB-C vào PC đang chạy PromptGate Deck.<br>Máy tự nối lại ngay khi PC sẵn sàng.</div></div>";
}
