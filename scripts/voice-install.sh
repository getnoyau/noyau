#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Installs Noyau's local voice engines: Vosk (recognition), Parakeet (dictation) and Piper (speech).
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

# Linux: the computer's own microphone and speaker go through ALSA. macOS has none of it: a device's browser microphone only.
OS="$(uname -s)"
if [ "$OS" != Darwin ] && { ! command -v arecord >/dev/null || ! command -v aplay >/dev/null; }; then
  echo "arecord/aplay manquants: installer alsa-utils." >&2
  exit 1
fi

# The python3 Noyau runs, and its pip: a flag only newer versions know is added only where it exists.
pip_install() {
  local flags=""
  if python3 -m pip install --help 2>/dev/null | grep -q -- --break-system-packages; then flags=--break-system-packages; fi
  python3 -m pip install -q $flags --target "$VOICE_DIR/pylibs" "$@"
}
loads() { PYTHONPATH="$VOICE_DIR/pylibs" python3 -c "import $1" >/dev/null 2>&1; }

# Libraries copied from another computer (another system or Python) do not load: all of them are replaced.
if { [ -d pylibs/vosk ] && ! loads vosk; } || { [ -d pylibs/sherpa_onnx ] && ! loads sherpa_onnx; }; then
  echo "→ The Python libraries in $VOICE_DIR/pylibs were built for another system: replacing them"
  rm -rf "$VOICE_DIR/pylibs"
fi

if ! loads vosk; then
  echo "→ Vosk (Python, isolé dans $VOICE_DIR/pylibs)"
  pip_install vosk
fi
loads vosk || { echo "Vosk does not load with $(command -v python3): recognition is not installed." >&2; exit 1; }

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

# Dictation: Parakeet TDT v3, far more accurate than the small models (25 languages, punctuation). It takes about 1.1 GB of
# memory while someone dictates. NOYAU_VOICE_PARAKEET=0 skips it (490 MB to download, 800 MB on disk); so does a machine under 4 GB.
PARAKEET="sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
PARAKEET_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models"
if [ "$OS" = Darwin ]; then
  MEMORY_KB="$(( $(sysctl -n hw.memsize) / 1024 ))"
else
  MEMORY_KB="$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo 2>/dev/null || true)"
fi
if [ "${NOYAU_VOICE_PARAKEET:-1}" != 0 ] && [ "${MEMORY_KB:-0}" -ge 3800000 ]; then
  if ! loads sherpa_onnx; then
    echo "→ sherpa-onnx (Python, in $VOICE_DIR/pylibs)"
    pip_install sherpa-onnx==2.0.4 numpy
  fi
  # No digest published for these two: these are the files served on 2026-12-19.
  [ -f silero_vad.onnx ] || verified_download silero_vad.onnx 9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6 "$PARAKEET_URL/silero_vad.onnx"
  if [ ! -d "$PARAKEET" ]; then
    echo "→ Dictation model Parakeet (~490 MB)"
    verified_download parakeet.tar.bz2 a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1 "$PARAKEET_URL/$PARAKEET.tar.bz2"
    # Moved into place once complete: an interrupted run never leaves half a model.
    rm -rf parakeet.unpack
    mkdir parakeet.unpack
    python3 -c "import tarfile; tarfile.open('parakeet.tar.bz2').extractall('parakeet.unpack', filter='data')"
    mv "parakeet.unpack/$PARAKEET" "$PARAKEET"
    rm -rf parakeet.unpack parakeet.tar.bz2
  fi
fi

# Piper is published here for Linux only.
if [ "$OS" = Darwin ]; then
  echo
  echo "Speech recognition is installed. Spoken answers are not available on macOS yet."
  exit 0
fi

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
