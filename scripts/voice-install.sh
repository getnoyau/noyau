#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Installs Noyau's local voice engines: Vosk (recognition) and Piper (speech).
# Everything lands in .data/voice, nothing is installed system-wide.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$ROOT/scripts/verified-download.sh"
VOICE_DIR="${NOYAU_DATA_DIR:-$ROOT/.data}/voice"
MODEL="vosk-model-small-fr-0.22"
PIPER_RELEASE="2023.11.14-2"
VOICE="fr_FR-siwis-medium"
VOICE_URL="https://huggingface.co/rhasspy/piper-voices/resolve/787e2bde51f316fdd6727dbe37b765f37c766413/fr/fr_FR/siwis/medium"

# SHA-256 of the archives whose MD5 matches https://alphacephei.com/vosk/models/model-list.json.
vosk_sha256() {
  case "$1" in
    vosk-model-small-fr-0.22) echo cabf6180e177eb9b3a9a9d43a437bd5e549f3a7d09525e5d69a3fed787be12ad ;;
    vosk-model-small-en-us-0.15) echo 30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498 ;;
    vosk-model-small-es-0.42) echo 09b239888f633ef2f0b4e09736e3d9936acfd810bc65d53fad45261762c6511f ;;
    vosk-model-small-de-0.15) echo b7e53c90b1f0a38456f4cd62b366ecd58803cd97cd42b06438e2c131713d5e43 ;;
  esac
}

mkdir -p "$VOICE_DIR/voices"
cd "$VOICE_DIR"

if ! command -v arecord >/dev/null || ! command -v aplay >/dev/null; then
  echo "arecord/aplay manquants: installer alsa-utils." >&2
  exit 1
fi

if [ ! -d "pylibs/vosk" ]; then
  echo "→ Vosk (Python, isolé dans $VOICE_DIR/pylibs)"
  pip3 install -q --break-system-packages --target "$VOICE_DIR/pylibs" vosk
fi

if [ ! -d "$MODEL" ]; then
  echo "→ Modèle de reconnaissance français (~66 Mo)"
  verified_download model.zip "$(vosk_sha256 "$MODEL")" "https://alphacephei.com/vosk/models/$MODEL.zip"
  python3 -c "import zipfile; zipfile.ZipFile('model.zip').extractall('.')"
  rm -f model.zip
fi

# Dictation in other interface languages: NOYAU_VOICE_LANGS="en es de" (names match apps/server/voice-service.js VOICE_MODELS).
for LANG_CODE in ${NOYAU_VOICE_LANGS:-}; do
  case "$LANG_CODE" in
    en) EXTRA="vosk-model-small-en-us-0.15" ;;
    es) EXTRA="vosk-model-small-es-0.42" ;;
    de) EXTRA="vosk-model-small-de-0.15" ;;
    *) continue ;;
  esac
  if [ ! -d "$EXTRA" ]; then
    echo "→ Recognition model $LANG_CODE ($EXTRA)"
    verified_download model.zip "$(vosk_sha256 "$EXTRA")" "https://alphacephei.com/vosk/models/$EXTRA.zip"
    python3 -c "import zipfile; zipfile.ZipFile('model.zip').extractall('.')"
    rm -f model.zip
  fi
done

if [ ! -x "piper/piper" ]; then
  echo "→ Piper (synthèse vocale)"
  # No digest published for this release: this is the file served since 2023-11-14.
  verified_download piper.tar.gz a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992 "https://github.com/rhasspy/piper/releases/download/$PIPER_RELEASE/piper_linux_x86_64.tar.gz"
  tar xzf piper.tar.gz
  rm -f piper.tar.gz
fi

if [ ! -f "voices/$VOICE.onnx" ]; then
  echo "→ Voix française (~61 Mo)"
  verified_download "voices/$VOICE.onnx.json" 3b3efdbcdcae930c40d8255527170ec5c87bf05e510b67f53d75fd028df40f43 "$VOICE_URL/$VOICE.onnx.json"
  verified_download "voices/$VOICE.onnx" b1d946fd68d0347155fa59bce0a018924abbef3c1561181db45ca463d83963ef "$VOICE_URL/$VOICE.onnx"
fi

echo "→ Test de la voix"
echo "Noyau est prêt." | ./piper/piper --model "voices/$VOICE.onnx" --output_raw 2>/dev/null | aplay -q -r 22050 -f S16_LE -t raw - || true

echo
echo "Installé. Périphérique de capture: régler NOYAU_VOICE_DEVICE dans noyau.service si « default » ne capte rien."
echo "Périphériques disponibles:"
arecord -l | sed -n 's/^carte \([0-9]\+\).*périphérique \([0-9]\+\).*/  plughw:\1,\2/p' || arecord -l
