package com.promptgate.deck;

import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Keeps the page on the PC, and shows the waiting screen (with a retry) when the PC is out of reach. */
public class DeckClient extends WebViewClient {
    private final MainActivity app;

    DeckClient(MainActivity app) { this.app = app; }

    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        return !MainActivity.isLocal(r.getUrl()); // never leave the PC's deck
    }

    @Override public void onPageFinished(WebView v, String u) {
        if (u != null && u.startsWith("http")) app.failed = false; // not the waiting page
    }

    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (!r.isForMainFrame()) return;
        app.failed = true;
        v.loadDataWithBaseURL(null, MainActivity.WAITING, "text/html", "utf-8", null);
        app.handler.removeCallbacks(app);
        app.handler.postDelayed(app, MainActivity.RETRY_MS);
    }
}
