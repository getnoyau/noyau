#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# ProxyCommand of the ssh alias noyau-tests: starts the machine with whichever Node is installed, so an update of Node never breaks the alias.
scripts=$(cd "$(dirname "$0")/.." && pwd)
IFS='
'
for node in "$(command -v node)" $(ls -d "$HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -rV) /opt/homebrew/bin/node /usr/local/bin/node; do
  [ -x "$node" ] && exec "$node" "$scripts/suites-vm.mjs" connect
done
echo "noyau-tests: no Node.js found in PATH, ~/.nvm, /opt/homebrew or /usr/local" >&2
exit 127
