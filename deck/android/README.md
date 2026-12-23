# PromptGate Deck for Android

A thin full-screen app around the deck page. It adds nothing the browser lacks except a cleaner window:
no address bar, screen kept on, immersive mode, and a "waiting for PC" screen that retries every 1.5 s
when the cable is out. It asks for no permission beyond network access, and talks only to
`127.0.0.1` / `localhost` (the PC, through `adb reverse`); any other address is refused.

## Install

1. Copy `PromptGate-Deck.apk` to the tablet, open it, allow "Install unknown apps" for the file manager once.
   Or, with the tablet on the cable and USB debugging on: `adb install -r PromptGate-Deck.apk`.
2. Open **PromptGate Deck** once. From then on the PC starts it by itself when you plug the cable in
   (the server uses the app whenever it is installed, and Chrome otherwise).

## Build

Needs JDK 17+, Node 18+ and an Android SDK with `platforms;android-34` and `build-tools;34.0.0`:

```
ANDROID_HOME=/path/to/sdk deck/android/build.sh      # writes dist/PromptGate-Deck.apk
```

The script signs with a key made on first use at `~/.promptgate-deck-android.jks` (override with
`DECK_KEYSTORE`). Keep that file: an update has to be signed with the same key, or Android asks you to
uninstall the old app first. The key is never stored in the repository.
