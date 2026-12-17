#!/usr/bin/env bash
set -euo pipefail
out=$1
mkdir "$out"
cp Dockerfile .dockerignore "$out/"
(cd "$2" && sha256sum -c SHA256SUMS)
for arch in amd64 arm64; do
  mkdir "$out/linux-$arch"
  tar xzf "$2"/*-linux-"$arch".tar.gz --strip-components=1 -C "$out/linux-$arch"
  grep -Fx "$GITHUB_SHA" "$out/linux-$arch/REVISION"
done
