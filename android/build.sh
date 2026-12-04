#!/bin/bash
# Build Klepi untuk Android tanpa Gradle (alat SDK dari paket Debian/Ubuntu):
#   sudo apt install android-sdk-platform-23 aapt apksigner zipalign dalvik-exchange openjdk-17-jdk
# Hasil: android/out/Klepi.apk
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(pwd)
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
OUT=$ROOT/out; B=$OUT/build
rm -rf "$B"; mkdir -p "$B/gen" "$B/classes" "$B/assets/www"

# 1. aset web: UI desktop + jembatan HP + gaya HP
cp -r ../src/. "$B/assets/www/"
rm -f "$B/assets/www/widget.html" "$B/assets/www/js/widget.js" "$B/assets/www/css/widget.css"
cp -r web/. "$B/assets/www/"
python3 - "$B/assets/www/index.html" <<'PY'
import sys; p=sys.argv[1]; s=open(p).read()
s=s.replace('<meta name="viewport" content="width=device-width, initial-scale=1">','<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">')
s=s.replace('<link rel="stylesheet" href="css/app.css">','<link rel="stylesheet" href="css/app.css">\n  <link rel="stylesheet" href="css/mobile.css">')
s=s.replace('<script type="module" src="js/app.js"></script>','<script src="js/bridge.js"></script>\n  <script type="module" src="js/app.js"></script>')
open(p,'w').write(s)
PY

# 2. resource + R.java
aapt package -f -m -J "$B/gen" -M AndroidManifest.xml -S res -I "$JAR" --min-sdk-version 24 --target-sdk-version 34

# 3. Java -> class -> dex
javac -nowarn --release 8 -cp "$JAR" -d "$B/classes" $(find java "$B/gen" -name '*.java') 2>&1 | grep -v 'warning' || true
ls "$B/classes/id/klepi/planner/MainActivity.class" >/dev/null
dalvik-exchange --dex --min-sdk-version=24 --output="$B/classes.dex" "$B/classes"

# 4. paket APK
aapt package -f -M AndroidManifest.xml -S res -A "$B/assets" -I "$JAR" -F "$B/unsigned.apk" -0 arsc --min-sdk-version 24 --target-sdk-version 34
(cd "$B" && aapt add unsigned.apk classes.dex >/dev/null)
zipalign -f -p 4 "$B/unsigned.apk" "$B/aligned.apk"

# 5. tanda tangan (kunci yang sama setiap build, supaya update bisa dipasang di atasnya)
KS=${KLEPI_KEYSTORE:-$ROOT/klepi.keystore}
# Password keystore diambil dari variabel lingkungan, jangan ditulis di file ini.
: "${KLEPI_KEYSTORE_PASS:?Set dulu KLEPI_KEYSTORE_PASS (password keystore kamu)}"
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -storepass "$KLEPI_KEYSTORE_PASS" -keypass "$KLEPI_KEYSTORE_PASS" -alias klepi -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Klepi" >/dev/null 2>&1
fi
apksigner sign --ks "$KS" --ks-pass env:KLEPI_KEYSTORE_PASS --ks-key-alias klepi --out "$OUT/Klepi.apk" "$B/aligned.apk"
apksigner verify "$OUT/Klepi.apk" && ls -la "$OUT/Klepi.apk"
