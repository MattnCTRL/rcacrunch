#!/bin/zsh
# Builds "RCA Crunch.app". Pass --install to copy it into /Applications.
set -euo pipefail
cd "$(dirname "$0")"
PROJECT="$(cd .. && pwd)"
APP="build/RCA Crunch.app"

(cd "$PROJECT" && [ -d node_modules ] || npm install --no-audit --no-fund)
(cd "$PROJECT" && npm run -s build:web)

rm -rf build && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -o "$APP/Contents/MacOS/RCACrunch" RCACrunch.swift

swiftc -o build/icon icon.swift && build/icon build/icon.png
mkdir build/AppIcon.iconset
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon.png --out "build/AppIcon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) build/icon.png --out "build/AppIcon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns build/AppIcon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf build/AppIcon.iconset build/icon

# The app runs the engine from this checkout, with the PATH that can find node and claude.
NODE_DIR="$(dirname "$(command -v node)")"
CLAUDE_DIR="$(dirname "$(command -v claude)")"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>RCA Crunch</string>
  <key>CFBundleDisplayName</key><string>RCA Crunch</string>
  <key>CFBundleIdentifier</key><string>com.nublear.rcacrunch</string>
  <key>CFBundleExecutable</key><string>RCACrunch</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHumanReadableCopyright</key><string>© 2026 Nublear. nublear.com</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>RCAProjectPath</key><string>$PROJECT</string>
  <key>RCAPath</key><string>$NODE_DIR:$CLAUDE_DIR:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
</dict>
</plist>
PLIST
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
echo "Built $APP"

if [[ "${1:-}" == "--install" ]]; then
  rm -rf "/Applications/RCA Crunch.app"
  cp -R "$APP" /Applications/
  echo "Installed /Applications/RCA Crunch.app"
fi
