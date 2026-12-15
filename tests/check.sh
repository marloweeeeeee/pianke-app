#!/usr/bin/env bash
set -euo pipefail
npm run build
go test ./...
go vet ./...
mkdir -p bin
CGO_ENABLED=0 go build -o bin/pianke ./cmd/pianke
node tests/smoke.mjs
node tests/journey.mjs
node tests/review.mjs
node tests/proxy.mjs
