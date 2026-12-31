#!/usr/bin/env bash
# Builds the Android app with Google's command-line tools and nothing else.
#   android/build.sh          assay.apk, signed with the key in ASSAY_KEY
#   android/build.sh debug    assay-debug.apk for tests, signed with a throwaway key
#   android/build.sh unsigned assay-unsigned.apk, to be signed somewhere else
# Needs Node, JDK 17 or later, and ANDROID_HOME with a platform (35 or later) and build-tools.
# ASSAY_KEY is a PKCS12 key store in base64, password "assay-key", alias "assay". Whoever has it can
# make updates that a phone accepts as Assay, so it belongs in a secret and never in this repository.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); mode=${1:-release}; out=${OUT:-$here/build}
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
tools=$(ls -d "$ANDROID_HOME"/build-tools/*/ | sort -V | tail -1); jar=$(ls "$ANDROID_HOME"/platforms/android-*/android.jar | sort -V | tail -1)
name=$(node -p "require('$here/../package.json').version"); code=$(( ($(date +%s) - 1767225600) / 60 ))
rm -rf "$out/work"; mkdir -p "$out/work/classes" "$out/work/assets"; w=$out/work
node "$here/../tools/pack-web.mjs" "$w/assets/www"
"$tools/aapt2" compile --dir "$here/res" -o "$w/res.zip"
"$tools/aapt2" link -o "$w/raw.apk" -I "$jar" --manifest "$here/AndroidManifest.xml" -A "$w/assets" --java "$w/gen" \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "$code" --version-name "$name" $([ "$mode" = debug ] && echo --debug-mode) "$w/res.zip"
javac -nowarn -Xlint:-options,-deprecation -source 17 -target 17 -classpath "$jar" -d "$w/classes" $(find "$here/java" "$w/gen" -name '*.java')
"$tools/d8" --lib "$jar" --min-api 26 $([ "$mode" = debug ] && echo --debug || echo --release) --output "$w" $(find "$w/classes" -name '*.class')
(cd "$w" && jar ufM raw.apk classes.dex)
"$tools/zipalign" -f -p 4 "$w/raw.apk" "$w/aligned.apk"
if [ "$mode" = unsigned ]; then cp "$w/aligned.apk" "$out/assay-unsigned.apk"; rm -rf "$w"; echo "$out/assay-unsigned.apk  version $name ($code)"; exit; fi
if [ "$mode" = debug ]; then
  apk=$out/assay-debug.apk; [ -f "$out/debug.p12" ] || keytool -genkeypair -storetype PKCS12 -keystore "$out/debug.p12" -storepass assay-key -alias assay -keyalg EC -groupname secp256r1 -validity 9000 -dname "CN=Assay test" 2>/dev/null
  key=$out/debug.p12
else
  apk=$out/assay.apk; key=$w/key.p12; : "${ASSAY_KEY:?Set ASSAY_KEY to the signing key}"; (umask 077; printf %s "$ASSAY_KEY" | base64 -d > "$key")
fi
"$tools/apksigner" sign --ks "$key" --ks-type PKCS12 --ks-pass pass:assay-key --ks-key-alias assay --v4-signing-enabled false --out "$apk" "$w/aligned.apk"
"$tools/apksigner" verify --min-sdk-version 26 --print-certs "$apk" | head -2
rm -rf "$w"
echo "$apk  version $name ($code), $(( $(wc -c < "$apk") / 1024 )) KB"
