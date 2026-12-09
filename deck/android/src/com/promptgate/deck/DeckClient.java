package com.promptgate.deck;

import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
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
        if (r.isForMainFrame()) fail(v);
    }

    /** Something other than the deck answered (an error page from another program on the port): wait and retry. */
    @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse res) {
        if (r.isForMainFrame() && res != null && res.getStatusCode() >= 400) fail(v);
    }

    /** The web view's process was killed (low memory on a small tablet): swap in a new web view, the screen stays. */
    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
        app.renderGone(); // WebView callbacks run on the UI thread
        return true;
    }

    private void fail(WebView v) {
        app.failed = true;
        v.loadDataWithBaseURL(null, MainActivity.WAITING, "text/html", "utf-8", null);
        app.handler.removeCallbacks(app);
        app.handler.postDelayed(app, MainActivity.RETRY_MS);
    }
}
