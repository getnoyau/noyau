#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# The whole bench on the Wayland desktop, a fresh desktop every 3 runs. Usage: run-bench-chunked.sh [runs=10] [run-chunks.mjs options]
here="$(cd "$(dirname "$0")" && pwd)"
runs="${1:-10}"
shift
exec node "$here/../run-chunks.mjs" --runner "$here/run-bench.sh" --runs "$runs" --out "${BENCH_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/noyau-bench.XXXXXX")}" "$@"
