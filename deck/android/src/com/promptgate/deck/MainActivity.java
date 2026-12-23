package com.promptgate.deck;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.ArrayList;
import java.util.List;

/**
 * Full-screen window onto the PromptGate Deck served by the PC. The PC opens it over the USB cable
 * with the pairing key in the address; the address is remembered, so the launcher icon works alone.
 * While the PC is out of reach the screen says so and retries every 1.5 seconds.
 * Stays on the deck: one stray Back or edge swipe does nothing (twice within 2 s leaves), and a web view
 * that Android kills for memory is rebuilt in place instead of restarting the whole screen.
 */
public class MainActivity extends Activity implements Runnable {
    private static final String PREFS = "deck";
    private static final String KEY_URL = "url";
    private static final String DEFAULT_URL = "http://127.0.0.1:7790/";
    static final long RETRY_MS = 1500;

    static final long LEAVE_WINDOW_MS = 2000;
    static final long GONE_CALM_MS = 30000;
    static final long GONE_PAUSE_MS = 3000;

    FrameLayout root;
    WebView web;
    Link link;
    String url;
    boolean failed = false;
    boolean rebuild = false;
    boolean started = false;
    long lastBack = 0;
    long lastGone = 0;
    final Handler handler = new Handler(Looper.getMainLooper());
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0a0d12"));
        setContentView(root);
        url = pick(getIntent());
        link = new Link(this, getSharedPreferences(PREFS, MODE_PRIVATE), url);
        new Thread(link, "deck-link").start();
        attachWeb();
        immersive();
    }

    /** A fresh web view with the deck's settings. */
    private WebView makeWeb() {
        WebView w = new WebView(this);
        w.setBackgroundColor(Color.parseColor("#0a0d12"));
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        w.setLongClickable(false);
        w.setHapticFeedbackEnabled(false);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);          // pairing key, page and lite mode live in localStorage
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        // Keep the renderer at foreground importance even while the screen is not in front, so Android
        // picks another process first when memory runs short (a 2 to 4 GB tablet).
        if (Build.VERSION.SDK_INT >= 26) w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        w.setWebChromeClient(new WebChromeClient());
        w.setWebViewClient(new DeckClient(this));
        return w;
    }

    private void attachWeb() {
        web = makeWeb();
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (!started && root.isAttachedToWindow()) web.onPause();
        failed = false;
        web.loadUrl(url);
    }

    /** The web view's process was killed or crashed: swap in a new web view (the activity stays), after a pause if it keeps happening. */
    void renderGone() {
        long now = System.currentTimeMillis();
        long delay = Guard.rebuildDelay(now, lastGone, GONE_CALM_MS, GONE_PAUSE_MS);
        lastGone = now;
        rebuild = true;
        handler.removeCallbacks(this);
        handler.postDelayed(this, delay);
    }

    private void rebuildWeb() {
        if (web != null) {
            root.removeView(web);
            try { web.destroy(); } catch (RuntimeException e) { /* already gone */ }
            web = null;
        }
        attachWeb();
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String next = pick(i);
        link.address(next);
        if (web == null) { url = next; return; }
        if (!next.equals(url)) { url = next; failed = false; web.loadUrl(url); } // new key: reload; same: leave it
        else if (failed) { handler.removeCallbacks(this); handler.post(this); } // cable just came back
    }

    /** Retry tick: the PC was out of reach, try the page again. */
    @Override public void run() {
        if (rebuild) { rebuild = false; rebuildWeb(); return; }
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

    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) { immersive(); keepEdges(); } }
    @Override public void onConfigurationChanged(android.content.res.Configuration c) { super.onConfigurationChanged(c); immersive(); keepEdges(); }
    // The page is paused only when the screen is really out of sight (stopped), not for a notification
    // shade, volume bar or keyboard that only takes focus: pausing then dropped the live stream.
    @Override protected void onStart() { super.onStart(); started = true; if (web != null) web.onResume(); }
    @Override protected void onResume() { super.onResume(); if (failed || rebuild) handler.post(this); }
    @Override protected void onStop() { started = false; if (web != null) web.onPause(); super.onStop(); }
    @Override protected void onDestroy() { link.end(); handler.removeCallbacksAndMessages(null); if (web != null) web.destroy(); super.onDestroy(); }

    /** Back is for leaving, but a swipe from the screen edge (the deck's own page swipes) is also Back: once is ignored. */
    @Override public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (Guard.leaveOnBack(now, lastBack, LEAVE_WINDOW_MS)) { lastBack = 0; moveTaskToBack(true); return; }
        lastBack = now;
        Toast.makeText(this, "Bấm Back lần nữa để thoát", Toast.LENGTH_SHORT).show();
    }

    /** Ask Android to leave the left and right screen edges to the deck instead of treating a swipe there as Back (the most it allows: 200 dp of height per edge). */
    private void keepEdges() {
        if (Build.VERSION.SDK_INT < 29) return;
        View d = getWindow().getDecorView();
        int w = d.getWidth(), h = d.getHeight();
        if (w <= 0 || h <= 0) return;
        float dp = getResources().getDisplayMetrics().density;
        int edge = (int) (40 * dp), tall = (int) (200 * dp), top = Math.max(0, (h - tall) / 2);
        List<Rect> r = new ArrayList<Rect>();
        r.add(new Rect(0, top, edge, top + tall));
        r.add(new Rect(w - edge, top, w, top + tall));
        d.setSystemGestureExclusionRects(r);
    }

    static final String WAITING = "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
        + "<body style='margin:0;height:100vh;display:grid;place-items:center;background:#0a0d12;color:#eceff4;font:16px sans-serif;text-align:center'>"
        + "<div><div style='font-size:22px;font-weight:600;margin-bottom:8px'>Đang chờ PC…</div>"
        + "<div style='color:#8b93a5'>Cắm cáp USB-C vào PC đang chạy PromptGate Deck.<br>Máy tự nối lại ngay khi PC sẵn sàng.</div></div>";
}
