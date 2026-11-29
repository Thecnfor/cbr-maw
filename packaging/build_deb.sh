#!/usr/bin/env bash
# 将 Linux release 产物打包为 .deb 安装包。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="$(tr -d '[:space:]' < VERSION)"
BUNDLE_DIR="$ROOT/apps/desktop/build/linux/x64/release/bundle"
SIDECAR_DIR="$ROOT/packaging/sidecars"
STAGE_DIR="$ROOT/build/deb-staging/cbr-maw_${VERSION}_amd64"
DEB_OUT="$ROOT/build/cbr-maw_${VERSION}_amd64.deb"

[ -x "$BUNDLE_DIR/cbr_maw" ] || { echo "缺少 $BUNDLE_DIR/cbr_maw，请先运行 bash packaging/build.sh linux" >&2; exit 1; }
[ -x "$SIDECAR_DIR/kernel" ] || { echo "缺少 $SIDECAR_DIR/kernel" >&2; exit 1; }
[ -x "$SIDECAR_DIR/collector" ] || { echo "缺少 $SIDECAR_DIR/collector" >&2; exit 1; }

rm -rf "$STAGE_DIR"
mkdir -p \
  "$STAGE_DIR/DEBIAN" \
  "$STAGE_DIR/opt/cbr-maw/resources" \
  "$STAGE_DIR/usr/bin" \
  "$STAGE_DIR/usr/share/applications"

# 1) DEBIAN/control
cat > "$STAGE_DIR/DEBIAN/control" <<EOF
Package: cbr-maw
Version: $VERSION
Section: utils
Priority: optional
Architecture: amd64
Maintainer: CBR-MAW Team <dev@cbrmaw.local>
Depends: libgtk-3-0, libblkid1, liblzma5, libstdc++6
Description: CBR-MAW Cross-Border Financial Risk Early Warning Workbench
EOF

# 2) Flutter bundle + sidecars (must sit beside cbr_maw executable)
cp -a "$BUNDLE_DIR/." "$STAGE_DIR/opt/cbr-maw/"
install -m 0755 "$SIDECAR_DIR/kernel" "$STAGE_DIR/opt/cbr-maw/kernel"
install -m 0755 "$SIDECAR_DIR/collector" "$STAGE_DIR/opt/cbr-maw/collector"

# 3) Read-only resources
cp -a "$ROOT/configs" "$STAGE_DIR/opt/cbr-maw/resources/"
cp -a "$ROOT/contracts" "$STAGE_DIR/opt/cbr-maw/resources/"
if [ -d "$ROOT/data/knowledge/corpus" ]; then
  mkdir -p "$STAGE_DIR/opt/cbr-maw/resources/data/knowledge"
  cp -a "$ROOT/data/knowledge/corpus" "$STAGE_DIR/opt/cbr-maw/resources/data/knowledge/"
fi

# 4) Launcher wrapper
cat > "$STAGE_DIR/usr/bin/cbr-maw" <<'EOF'
#!/usr/bin/env bash
exec /opt/cbr-maw/cbr_maw --resource-home /opt/cbr-maw/resources "$@"
EOF
chmod 0755 "$STAGE_DIR/usr/bin/cbr-maw"

# 5) Desktop entry
cat > "$STAGE_DIR/usr/share/applications/cbr-maw.desktop" <<'EOF'
[Desktop Entry]
Name=CBR-MAW
Comment=Cross-Border Financial Risk Early Warning Workbench
Exec=/usr/bin/cbr-maw
Terminal=false
Type=Application
Categories=Finance;Office;
StartupWMClass=com.cbrmaw.cbr_maw
EOF
chmod 0644 "$STAGE_DIR/usr/share/applications/cbr-maw.desktop"

dpkg-deb --build --root-owner-group "$STAGE_DIR" "$DEB_OUT"
rm -rf "$STAGE_DIR"
echo "Built: $DEB_OUT"
