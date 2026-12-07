#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Run on a Mac (Intel or Apple Silicon): builds a universal Noyau.app, as .dmg and .zip.
# Requirements: Node 22+ (brew install node) and the Xcode command line tools (xcode-select --install).
# Output: apps/desktop/app/dist/Noyau-<version>-mac-universal.dmg
set -euo pipefail
[ "$(uname)" = Darwin ] || { echo "Ce script se lance sur macOS. Pour Windows : scripts/build-win-docker.sh" >&2; exit 1; }
command -v node >/dev/null || { echo "Node introuvable : brew install node" >&2; exit 1; }
APP="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP"
npm ci --include=dev --no-audit --no-fund
# Without an Apple certificate: ad hoc signing (the app runs on this Mac; elsewhere, right-click → Open the first time).
# Developer ID signing + notarization: CSC_LINK=devid.p12 CSC_KEY_PASSWORD=… APPLE_API_KEY=AuthKey.p8 APPLE_API_KEY_ID=… APPLE_API_ISSUER=…
node scripts/build.mjs mac
ls -lh dist/*.dmg dist/*.zip
echo
echo "Installe : open \"$(ls dist/*.dmg | head -1)\" puis glisse Noyau dans Applications."
