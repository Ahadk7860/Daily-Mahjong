#!/usr/bin/env bash
# Pulls the generated mahjong.money landing images (web exports + screenshots) into the repo.
# They were made in Higgsfield; see assets/landing-manifest.json for jobs and prompts.
set -euo pipefail
URL=https://d2ol7oe51mr4n9.cloudfront.net/user_3MndwjCeWPSKhiYS9ZC2lrutTRd/8adc2b2a-10d5-49ac-a82d-d227047df4ad.tar
SUM=61918e29ee8e37bcb2352ef10ec98768b4d0fd781264bd73778da6ebe53fc297
cd "$(dirname "$0")/.."
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/a.tar" "$URL"
echo "$SUM  $tmp/a.tar" | sha256sum -c -
mkdir -p "$tmp/x" && tar xf "$tmp/a.tar" -C "$tmp/x"
cp -r "$tmp/x/assets/." assets/
if [ -n "${SCREENSHOT_DIR:-}" ]; then mkdir -p "$SCREENSHOT_DIR" && cp "$tmp/x/screenshots/"* "$SCREENSHOT_DIR"/; fi
echo "Landing assets in place."
