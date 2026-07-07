#!/bin/bash
# CutTransfer installer (macOS)
#
# Installs both panels on this machine:
#   1. CutTransfer Linker (CEP)  — copied into Adobe's CEP extensions folder,
#      unsigned-panel loading enabled (PlayerDebugMode).
#   2. CutTransfer (UXP conform panel) — installed from CutTransfer.ccx via
#      Adobe's plugin installer; falls back to opening the file with
#      Creative Cloud Desktop.
#
# Usage: copy the whole CutTransfer folder to the computer, then:
#   cd CutTransfer && ./install.sh
#
# Restart Premiere Pro afterwards.

set -e
DIR="$(cd "$(dirname "$0")" && pwd)"

echo "== CutTransfer installer =="

# --- 1. CEP linker panel ----------------------------------------------------
CEP_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions"
mkdir -p "$CEP_DIR"
rm -rf "$CEP_DIR/CutTransferLinker"
cp -R "$DIR/cep-linker" "$CEP_DIR/CutTransferLinker"
for v in 10 11 12 13; do
  defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1
done
echo "✓ CutTransfer Linker installed (Window > Extensions > CutTransfer Linker)"

# --- 2. UXP conform panel ---------------------------------------------------
CCX="$DIR/CutTransfer.ccx"
UPIA="/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent"

if [ ! -f "$CCX" ]; then
  echo "✗ CutTransfer.ccx not found next to install.sh — copy the full folder."
  exit 1
fi

if [ -x "$UPIA" ]; then
  echo "Installing UXP panel via Adobe plugin installer…"
  if "$UPIA" --install "$CCX"; then
    echo "✓ CutTransfer UXP panel installed (Window > UXP Plugins > CutTransfer)"
  else
    echo "! Installer refused the package (unsigned). Falling back to Creative Cloud…"
    open "$CCX" || true
    echo "  If that fails too, load it with UXP Developer Tools instead:"
    echo "  Add Plugin → select $DIR/manifest.json → Load."
  fi
else
  echo "Opening CutTransfer.ccx with Creative Cloud Desktop…"
  open "$CCX" || true
  echo "  If nothing happens, load it with UXP Developer Tools instead:"
  echo "  Add Plugin → select $DIR/manifest.json → Load."
fi

echo ""
echo "Done. Restart Premiere Pro to pick up both panels."
