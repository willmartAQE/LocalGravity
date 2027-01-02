#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/build"
/usr/bin/arch -arm64 /usr/bin/xcrun swiftc \
  -O \
  -target arm64-apple-macos13.0 \
  -framework Foundation \
  -framework AppKit \
  -framework PDFKit \
  -framework Vision \
  "$ROOT/native/iuman-document-ocr.swift" \
  -o "$ROOT/build/iuman-document-ocr"
chmod 755 "$ROOT/build/iuman-document-ocr"
echo "Built $ROOT/build/iuman-document-ocr"
