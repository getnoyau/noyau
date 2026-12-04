#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Construit les exécutables Windows depuis Linux (ou macOS) avec l'image officielle electron-builder + wine.
# Sortie : apps/desktop/app/dist/Noyau-<version>-setup-x64.exe, -setup-arm64.exe, -portable.exe
set -euo pipefail
APP="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="${NOYAU_BUILDER_IMAGE:-electronuserland/builder:wine}"
mkdir -p "$HOME/.cache/electron" "$HOME/.cache/electron-builder"
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -e HOME=/tmp/home -e ELECTRON_CACHE=/cache/electron -e ELECTRON_BUILDER_CACHE=/cache/electron-builder \
  -v "$APP/../..:/project" \
  -v "$HOME/.cache/electron:/cache/electron" \
  -v "$HOME/.cache/electron-builder:/cache/electron-builder" \
  -w /project/desktop/app \
  "$IMAGE" \
  bash -c 'mkdir -p "$HOME" && npm ci --include=dev --no-audit --no-fund && node scripts/build.mjs win'
ls -l "$APP"/dist/*.exe
