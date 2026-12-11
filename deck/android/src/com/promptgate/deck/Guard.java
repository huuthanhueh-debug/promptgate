package com.promptgate.deck;

/** The small decisions of the app that need no Android classes, so they can be tested on a plain JVM. */
final class Guard {
    private Guard() { }

    /** Back leaves the deck only when pressed twice within windowMs; one stray Back or edge swipe stays on the deck. */
    static boolean leaveOnBack(long now, long lastBack, long windowMs) {
        return lastBack > 0 && now - lastBack >= 0 && now - lastBack <= windowMs;
    }

    /** A web view that died a moment ago is rebuilt after a pause, so a page that keeps crashing cannot spin the CPU. */
    static long rebuildDelay(long now, long lastGone, long calmMs, long pauseMs) {
        return lastGone > 0 && now - lastGone < calmMs ? pauseMs : 0;
    }
}
