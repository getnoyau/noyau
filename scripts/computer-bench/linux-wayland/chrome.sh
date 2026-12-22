#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Chrome as a native Wayland window (the bench desktop has no X11), accessibility on for the page reader.
# This desktop has no keyring: without a plain password store, Chrome waits for one before it loads its first page.
exec "${REAL_CHROME:-google-chrome}" --ozone-platform=wayland --password-store=basic --enable-features=UseOzonePlatform "$@"
