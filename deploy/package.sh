#!/usr/bin/env bash
# Run on a Linux development machine after a clean checkout, never on the VPS.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(realpath "${1:?pass an existing empty output directory}")
[[ -d "$out" && "$out/" != "$PWD/"* && -z "$(ls -A "$out")" ]]
[[ -z "$(git status --porcelain)" ]] || { echo "Expected a clean worktree"; exit 1; }
revision=$(git rev-parse HEAD)
version=$(node -p '"v"+require("./package.json").version')
for doc in README.md CHANGELOG.md AGENTS.md docs/review.md "docs/$version.md" deploy/README.md deploy/pianke.service web/src/main.tsx cmd/pianke/main.go; do
  grep -Fq "$version" "$doc" || { echo "Missing $version in $doc"; exit 1; }
done
npm run check
go mod verify
[[ -z "$(git status --porcelain)" ]]
work=$(mktemp -d)
python3 scripts/source.py > cmd/pianke/web/assets/source.tar.gz
for arch in amd64 arm64; do
  name="pianke-$version-linux-$arch"
  mkdir "$work/$name"
  CGO_ENABLED=0 GOOS=linux GOARCH=$arch go build -mod=readonly -trimpath -buildvcs=false \
    -ldflags "-s -w -X main.revision=$revision" -o "$work/$name/pianke" ./cmd/pianke
  cp deploy/{pianke.service,Caddyfile.example,README.md,snapshot.py,backup.sh,maps.py} "$work/$name/"
  cp web/public/assets/{leaflet,heic,exifr,gcoord}-LICENSE.txt "$work/$name/"
  cp web/public/assets/fonts/OFL.txt "$work/$name/fonts-OFL.txt"
  cp LICENSE THIRD_PARTY.md SECURITY.md cmd/pianke/web/assets/source.tar.gz "$work/$name/"
  CGO_ENABLED=0 GOOS=linux GOARCH=$arch python3 scripts/notices.py "$work/$name/licenses"
  echo "$revision" > "$work/$name/REVISION"
  if [[ "$(go env GOHOSTARCH)" == "$arch" ]]; then
    node tests/proxy.mjs "$work/$name/pianke"
  fi
  tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u+rwX,go+rX,go-w' \
    -C "$work" -cf - "$name" | gzip -n > "$out/$name.tar.gz"
done
(cd "$out" && sha256sum *.tar.gz > SHA256SUMS && sha256sum -c SHA256SUMS)
