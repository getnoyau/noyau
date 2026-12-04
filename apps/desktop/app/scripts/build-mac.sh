#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# À lancer sur un Mac (Intel ou Apple Silicon) : construit Noyau.app universel, en .dmg et .zip.
# Prérequis : Node 22+ (brew install node) et les outils Xcode en ligne de commande (xcode-select --install).
# Sortie : apps/desktop/app/dist/Noyau-<version>-mac-universal.dmg
set -euo pipefail
[ "$(uname)" = Darwin ] || { echo "Ce script se lance sur macOS. Pour Windows : scripts/build-win-docker.sh" >&2; exit 1; }
command -v node >/dev/null || { echo "Node introuvable : brew install node" >&2; exit 1; }
APP="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP"
npm ci --include=dev --no-audit --no-fund
# Sans certificat Apple : signature ad hoc (l'app se lance sur ce Mac ; ailleurs, clic droit → Ouvrir la première fois).
# Signature Developer ID + notarisation : CSC_LINK=devid.p12 CSC_KEY_PASSWORD=… APPLE_API_KEY=AuthKey.p8 APPLE_API_KEY_ID=… APPLE_API_ISSUER=…
node scripts/build.mjs mac
ls -lh dist/*.dmg dist/*.zip
echo
echo "Installe : open \"$(ls dist/*.dmg | head -1)\" puis glisse Noyau dans Applications."
