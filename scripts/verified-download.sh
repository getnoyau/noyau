# SPDX-License-Identifier: AGPL-3.0-only
# Sourced by the installers of optional engines: a file is kept only when it is the one that was pinned.
# verified_download <file> <sha256> <url>
verified_download() {
  local file="$1" expected="$2" url="$3" actual
  rm -f "$file.part"
  curl -fL --progress-bar -o "$file.part" "$url" || { rm -f "$file.part"; echo "Download failed: $url" >&2; return 1; }
  actual="$({ command -v sha256sum >/dev/null && sha256sum "$file.part" || shasum -a 256 "$file.part"; } | cut -d' ' -f1)"
  if [ "$actual" != "$expected" ]; then
    rm -f "$file.part"
    echo "Checksum mismatch, nothing installed: $url" >&2
    return 1
  fi
  mv -f "$file.part" "$file"
}
