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

    /**
     * How long the PC may stay silent before the USB link is reset. With a computer on the other end the first
     * try comes after 45 s (a PC that is merely slow to start gets there first), then ever less often: it may be
     * sitting at the sign-in screen. With power only, no computer in sight, there is no hurry at all.
     */
    static long replugWait(int tries, boolean host) {
        long s = host ? 45 : 300;
        for (int i = 0; i < tries && s < 1800; i++) s *= 3;
        return Math.min(s, 1800) * 1000;
    }
}
