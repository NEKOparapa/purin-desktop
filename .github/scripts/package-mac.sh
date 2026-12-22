#!/usr/bin/env bash
set -euo pipefail

log=$(mktemp)
trap 'rm -f "$log"' EXIT

# dmgbuild can race macOS when ejecting its temporary image. Only repeat the
# affected architecture, never force-eject a device or retry a signing failure.
for arch in x64 arm64; do
  for attempt in 1 2 3; do
    if npm run "package:mac:$arch" -- "$@" 2>&1 | tee "$log"; then
      break
    else
      status=$?
    fi
    if (( attempt == 3 || status >= 128 )) ||
       ! grep -Eiq 'Unable to detach device cleanly:.*Resource busy' "$log"; then
      exit "$status"
    fi
    delay=$((10 * attempt))
    echo "::warning::macOS could not eject the $arch image. Retrying in ${delay}s ($((attempt + 1))/3)."
    sleep "$delay"
  done
done
