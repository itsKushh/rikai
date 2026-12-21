#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sdk=${ANDROID_HOME:?Android SDK 35}
tools="$sdk/build-tools/35.0.0"
jar="$sdk/platforms/android-35/android.jar"
npm ci --ignore-scripts --no-audit --no-fund
node prepare.cjs
mkdir -p build
out="$(mktemp -d "$PWD/build/apk.XXXXXX")"
mkdir -p "$out"/{classes,res/drawable}
cp ../assets/rikai-mini-icon.png "$out/res/drawable/rikai.png"
"$tools/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$tools/aapt2" link -I "$jar" --manifest android/AndroidManifest.xml -A Resources -o "$out/base.apk" "$out/res.zip"
javac --release 11 -classpath "$jar" -d "$out/classes" android/*.java
"$tools/d8" --lib "$jar" --min-api 29 --output "$out" "$out"/classes/app/rikai/remote/*.class
(cd "$out" && zip -q base.apk classes.dex)
"$tools/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
if [[ ! -f build/debug.p12 ]]; then
 keytool -genkeypair -alias debug -keystore build/debug.p12 -storepass android -keyalg RSA -keysize 3072 -dname "CN=Rikai Test" -validity 365
fi
"$tools/apksigner" sign --ks build/debug.p12 --ks-pass pass:android --out build/Rikai-test.apk "$out/aligned.apk"
"$tools/apksigner" verify --verbose build/Rikai-test.apk
