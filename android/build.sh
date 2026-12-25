#!/bin/sh
# Builds and signs the Android app: ANDROID_HOME=<sdk> KEYSTORE=<file> KEYPASS_FILE=<file> sh android/build.sh <out.apk> [debug]
# The same signing key must be used every time, or phones refuse the update. Never put the key in this repository.
set -e
out=$(realpath "$1"); cd "$(dirname "$0")"
bt=$ANDROID_HOME/build-tools/35.0.1; jar=$ANDROID_HOME/platforms/android-35/android.jar; w=$(mktemp -d)
"$bt/aapt2" compile --dir res -o "$w/res.zip"
"$bt/aapt2" link -o "$w/a.apk" -I "$jar" --manifest AndroidManifest.xml --java "$w/gen" --min-sdk-version 26 --target-sdk-version 34 \
  --version-code 1 --version-name 1.0 ${2:+--debug-mode} "$w/res.zip"
javac -nowarn --release 11 -cp "$jar" -d "$w/cls" $(find "$w/gen" src -name '*.java')
"$bt/d8" --release --min-api 26 --lib "$jar" --output "$w" $(find "$w/cls" -name '*.class')
(cd "$w" && zip -q a.apk classes.dex)
"$bt/zipalign" -f 4 "$w/a.apk" "$w/b.apk"
"$bt/apksigner" sign --ks "$KEYSTORE" --ks-pass "file:$KEYPASS_FILE" --out "$out" "$w/b.apk"
rm -f "$out.idsig"; rm -r "$w"
