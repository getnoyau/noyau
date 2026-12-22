#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Same as ../run-bench-chunked.sh, on the Wayland desktop: a fresh desktop and bus every 3 runs. Usage: run-bench-chunked.sh [runs=10]
here="$(cd "$(dirname "$0")" && pwd)"
runs="${1:-10}"
scenarios=("two windows" "no Chrome" "native select" "multi-step" "long text" "layout shift" "vault sign-in" "captcha")
out="$(mktemp)"
for scenario in "${scenarios[@]}"; do
  left="$runs"
  while [ "$left" -gt 0 ]; do
    chunk=$(( left > 3 ? 3 : left ))
    "$here/run-bench.sh" --runs "$chunk" --only "$scenario" 2>/dev/null | grep -E "^(ok|FAIL) " | tee -a "$out"
    left=$(( left - chunk ))
  done
done
echo
echo "Scenario | success | first failures"
for scenario in "${scenarios[@]}"; do
  ok=$(grep -E "^ok +${scenario}" "$out" | wc -l)
  bad=$(grep -E "^FAIL ${scenario}" "$out" | wc -l)
  echo "${scenario} | ${ok}/$(( ok + bad )) | $(grep -E "^FAIL ${scenario}" "$out" | head -2 | cut -c1-200 | tr '\n' ';')"
done
rm -f "$out"
