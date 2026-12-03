#!/bin/sh
# Build the Windows installer from Linux/macOS using the NSIS bundled with electron-builder.
set -e
cd "$(dirname "$0")/.."
node build-win.js
N=$(ls -d ~/.cache/electron-builder/nsis-*/nsis-*/ | head -1)
mkdir -p dist
cd installer && NSISDIR="$N" "$N/linux/makensis" -V2 installer.nsi
