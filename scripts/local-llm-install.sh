#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Installs the small local model used to review to-dos and comments.
# No AI quota is used: llama.cpp serves the model on the machine.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$ROOT/scripts/verified-download.sh"
DIR="${NOYAU_DATA_DIR:-$ROOT/.data}/llm"
LLAMA_RELEASE="b6280"
MODEL_SMALL_URL="https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf"
MODEL_LARGE_URL="https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/7dabda4d13d513e3e842b20f0d435c732f172cbe/qwen2.5-3b-instruct-q4_k_m.gguf"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) LLAMA_BUILD="ubuntu-x64"; LLAMA_SHA="ac01dfe6ff999daafb3f78f9fe2b503e7a40c7f498cb1a822aec4e9e7df780a6" ;;
  Darwin-arm64) LLAMA_BUILD="macos-arm64"; LLAMA_SHA="dffe11c77dd0eb24754ea1295ccb72bd00293d7f89a80bff5a9d8003e3245e83" ;;
  Darwin-x86_64) LLAMA_BUILD="macos-x64"; LLAMA_SHA="665b48f5b987c3b749a681bd4d2d61a3ef831099f6ad0e84b79b306ea6b1ceb9" ;;
  *) echo "No llama.cpp build for $(uname -s) $(uname -m): put your own llama-server in $DIR/build/bin." >&2; LLAMA_BUILD="" ;;
esac

mkdir -p "$DIR"
cd "$DIR"

# A binary that does not start here (data moved from another computer) is replaced.
if ! build/bin/llama-server --version >/dev/null 2>&1; then
  [ -n "$LLAMA_BUILD" ] || exit 1
  echo "→ llama.cpp ($LLAMA_RELEASE, $LLAMA_BUILD)"
  verified_download llama.zip "$LLAMA_SHA" "https://github.com/ggml-org/llama.cpp/releases/download/$LLAMA_RELEASE/llama-$LLAMA_RELEASE-bin-$LLAMA_BUILD.zip"
  # Removed first: unpacking over a link would write into the file it points to.
  rm -rf "${DIR:?}/build/bin"
  python3 -c "import zipfile; zipfile.ZipFile('llama.zip').extractall('.')"
  rm -f llama.zip
  chmod +x build/bin/*
fi

if [ ! -f "qwen.gguf" ]; then
  echo "→ Modèle Qwen2.5 1.5B quantifié (~1,1 Go) — relecture, repli mémoire"
  verified_download qwen.gguf 6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e "$MODEL_SMALL_URL"
fi

if [ ! -f "qwen3b.gguf" ]; then
  echo "→ Modèle Qwen2.5 3B quantifié (~2,0 Go) — analyse et classement"
  verified_download qwen3b.gguf 626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d "$MODEL_LARGE_URL"
fi

echo "→ Test"
"$DIR/build/bin/llama-server" -m "$DIR/qwen.gguf" -t 4 -c 512 --port 8119 --host 127.0.0.1 >/dev/null 2>&1 &
PID=$!
for _ in $(seq 1 60); do
  sleep 1
  if curl -sf -m 2 http://127.0.0.1:8119/health >/dev/null 2>&1; then break; fi
done
curl -sf -m 2 http://127.0.0.1:8119/health && echo " → modèle prêt"
kill "$PID" 2>/dev/null || true

echo
echo "Installé. Noyau démarre le modèle à la demande et l'arrête après 5 minutes sans usage."
echo "3B (~1,9 Go de RAM) si la machine a plus de 2,2 Go libres, 1.5B (~1,0 Go) sinon."
