#!/usr/bin/env bash
set -euo pipefail

url=$1
sha256=$2
output=$3
partial="$output.part"
trap 'rm -f -- "$partial"' EXIT

for attempt in 1 2 3; do
  request_url=$url
  if (( attempt > 1 )); then
    # Request a fresh GitHub release redirect if the previous signed URL expired.
    request_url="$url?retry=${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-$attempt"
  fi
  if curl -fsSL --connect-timeout 15 --max-time 180 "$request_url" -o "$partial" &&
     printf '%s  %s\n' "$sha256" "$partial" | sha256sum --check; then
    mv -f -- "$partial" "$output"
    exit 0
  fi
  echo "Download or checksum check failed for ${url##*/} (attempt $attempt/3)." >&2
  if (( attempt < 3 )); then sleep "$((attempt * 5))"; fi
done
exit 1
