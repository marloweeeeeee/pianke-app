#!/usr/bin/env bash
# Adapter for the isolated browser suites on a Linux Docker runner.
set -eu
if [[ $1 == -version ]]; then exec docker run --rm "$TEST_IMAGE" -version; fi
[[ $1 == -data && $3 == -port && $4 == 0 ]]
dir=$2
mkdir -p "$dir"
shift 4
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
exec docker run --rm -i --user "$(id -u):$(id -g)" -v "$dir:/data" \
  -p "127.0.0.1:$port:$port" "$TEST_IMAGE" -data /data -listen 0.0.0.0 -port "$port" "$@"
