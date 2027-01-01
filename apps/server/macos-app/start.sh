#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# start.sh <Noyau.app> <node> [arguments]: starts Node through the application when macOS accepts it, directly otherwise,
# so a missing or refused application never leaves Noyau down. A file named "off" beside this one turns the application off.
app=$1
shift
requirement='=anchor apple generic and identifier "app.noyau.service" and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "GC74C5ZJ8Z"'
if [ -e "$(dirname "$0")/off" ]; then
  echo "Noyau: the application is off, starting Node directly." >&2
elif /usr/bin/codesign --verify --strict -R "$requirement" "$app" 2>/dev/null && "$app/Contents/MacOS/Noyau" --check 2>/dev/null; then
  exec "$app/Contents/MacOS/Noyau" "$@"
else
  echo "Noyau: the application is missing or refused, starting Node directly." >&2
fi
exec "$@"
