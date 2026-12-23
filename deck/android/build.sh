#!/usr/bin/env bash
# Builds PromptGate-Deck.apk with the Android command-line tools only (no Gradle, no Android Studio).
# Needs: JDK 17+, Node 18+ (draws the icon), and an Android SDK with platforms;android-34 and
# build-tools;34.0.0 (ANDROID_HOME or ANDROID_SDK_ROOT). Output: dist/PromptGate-Deck.apk
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$SDK" ] || { echo "Set ANDROID_HOME to the Android SDK folder." >&2; exit 1; }
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
JAR="$SDK/platforms/android-34/android.jar"
[ -f "$JAR" ] || { echo "Missing $JAR (sdkmanager \"platforms;android-34\")." >&2; exit 1; }
OUT="$ROOT/dist"; B="$HERE/build"
KS="${DECK_KEYSTORE:-$HOME/.promptgate-deck-android.jks}"
rm -rf "$B"; mkdir -p "$B/res" "$B/classes" "$B/dex" "$OUT"
cp -r "$HERE/res/." "$B/res/"

# Icon: the same drawing the deck serves to the tablet's browser, at each launcher density.
for d in "mdpi 48" "hdpi 72" "xhdpi 96" "xxhdpi 144" "xxxhdpi 192"; do
  set -- $d; mkdir -p "$B/res/mipmap-$1"
  node -e "process.stdout.write(require('$ROOT/deck/lib/png.js').icon($2, false))" > "$B/res/mipmap-$1/ic_launcher.png"
done

"$BT/aapt2" compile --dir "$B/res" -o "$B/res.zip"
"$BT/aapt2" link -o "$B/base.apk" -I "$JAR" --manifest "$HERE/AndroidManifest.xml" \
  --min-sdk-version 24 --target-sdk-version 34 --version-code 1 --version-name 1.0.0 "$B/res.zip"
javac -nowarn -encoding UTF-8 --release 8 -classpath "$JAR" -d "$B/classes" $(find "$HERE/src" -name '*.java')
"$BT/d8" --release --min-api 24 --lib "$JAR" --output "$B/dex" $(find "$B/classes" -name '*.class')
(cd "$B/dex" && zip -q -j "$B/base.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$B/base.apk" "$B/aligned.apk"

# A local signing key, made on first use and kept outside the repository. Keep it: an update must be
# signed with the same key, or Android asks to uninstall the old app first.
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -storepass promptgate -keypass promptgate -alias deck \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=PromptGate Deck" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:promptgate --key-pass pass:promptgate --out "$OUT/PromptGate-Deck.apk" "$B/aligned.apk"
"$BT/apksigner" verify --verbose "$OUT/PromptGate-Deck.apk" | head -4
rm -rf "$B"
echo "Built $OUT/PromptGate-Deck.apk ($(du -h "$OUT/PromptGate-Deck.apk" | cut -f1))"
