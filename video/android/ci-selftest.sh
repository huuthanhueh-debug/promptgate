#!/usr/bin/env bash
# Runs on an Android emulator in CI: install the APK, start it in self-test mode (renders a
# short video inside the WebView and saves it through the Java bridge), then read the verdict
# from logcat. Exit 0 only when a real video file was written on the device.
set -u
# Paths are relative to the app folder, wherever the script is called from.
DIST="$(cd "$(dirname "$0")/.." && pwd)/dist"
APK="$DIST/promptgate-video.apk"
PKG=com.promptgate.video
adb install -r "$APK" || exit 1

# Waits for the verdict of the self-test that was just started; exits when it is not "ok".
await_verdict() {
  local verdict=""
  for _ in $(seq 1 60); do
    verdict=$(adb logcat -d -s PGV:I | grep -o 'PGV_SELFTEST \(ok\|fail\|error\|timeout\).*' | tail -1)
    [ -n "$verdict" ] && break
    sleep 3
  done
  adb exec-out screencap -p > "$DIST/emulator.png"
  adb logcat -d > "$DIST/logcat.txt"
  echo "$1: ${verdict:-none (timed out)}"
  case "$verdict" in "PGV_SELFTEST ok"*) return ;; esac
  # Nothing useful reached the job log before: show how far the app got and what it logged.
  echo "last stage: $(adb logcat -d -s PGV:I | grep -o 'PGV_STAGE.*' | tail -1)"
  echo "--- app and WebView log (last 150 lines) ---"
  adb logcat -d | grep -E 'PGV|AndroidRuntime|chromium|WebView|MediaRecorder|MediaCodec|relaunch' | tail -150
  exit 1
}

adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity" --ez selftest true || exit 1
await_verdict "verdict"
saved=$(adb shell ls -l /sdcard/Movies/PromptGateVideo/ 2>&1)
echo "$saved"
echo "$saved" | grep -q 'pgv-selftest' || { echo "exported file not found on the device"; exit 1; }

# Second start, with the Activity recreated before its first page has loaded: a font size change
# is not in configChanges, so each one recreates it. This used to leave a blank screen, at random,
# when Android applied its theme colours right after boot.
adb shell am force-stop "$PKG"
adb logcat -c
adb shell "am start -n $PKG/.MainActivity --ez selftest true; for s in 1.15 1.3 1.15 1.3 1.0; do sleep 0.3; settings put system font_scale \$s; done" || exit 1
await_verdict "verdict after recreation"
echo "recreations seen: $(grep -c "relaunch: Window.*$PKG" "$DIST/logcat.txt")"
echo "device self-test passed"
