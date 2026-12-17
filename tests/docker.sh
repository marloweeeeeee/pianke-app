#!/usr/bin/env bash
# Dedicated, disposable CI runner only. Never mount a developer's ./data.
set -euo pipefail
TEST_IMAGE=$(awk '/^x-image:/{print $3}' compose.yaml)
export TEST_IMAGE
work=$(mktemp -d)
cp compose.yaml "$work/"
docker image inspect "$TEST_IMAGE" --format 'bytes={{.Size}} user={{.Config.User}}'
docker run --rm --entrypoint sh "$TEST_IMAGE" -ec '
  test "$(id -u)" = 10001
  test -f /etc/ssl/certs/ca-certificates.crt
  test -f /usr/share/zoneinfo/Asia/Shanghai
  test -f /licenses/LICENSE
  test -d /licenses/dependencies/go
  test ! -e /data/pianke.db
  for tool in go node gcc; do if command -v "$tool"; then exit 1; fi; done
'
(
  cd "$work"
  trap 'docker compose down' EXIT
  start() {
    docker compose up -d --pull never
    for i in {1..35}; do
      if [[ $(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q pianke)") == healthy ]]; then return; fi
      sleep 1
    done
    docker compose logs
    exit 1
  }
  base=http://127.0.0.1:5231
  start
  test "$(docker compose exec -T pianke stat -c %u:%a /data)" = 10001:700
  test "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/entries")" = 401
  test "$(curl -s -H 'Host: invalid.example' -o /dev/null -w '%{http_code}' "$base/healthz")" = 403
  docker compose down
  printf '%s\n' 'test-password-only' | docker compose run --rm -T --no-deps --entrypoint pianke pianke -data /data -init-owner fixture
  start
  docker compose restart pianke
  curl --retry 8 --retry-connrefused -fsS "$base/api/session" | jq -e .ready
  docker compose down
  export PIANKE_ORIGIN=https://journal.example.org
  start
  curl -fsS -H 'Host: journal.example.org' "$base/api/session" | jq -e .ready
  docker compose down
  # Upgrade a synthetic rc.4 account, preserving an existing non-empty mount.
  curl -fsSLO https://github.com/marloweeeeeee/pianke-app/releases/download/v1.0.0-rc.4/pianke-v1.0.0-rc.4-linux-amd64.tar.gz
  echo "30c54f63fba18b5f1877afeec7a45a8e030bd3553c37c549003803cf17d5cd7a  pianke-v1.0.0-rc.4-linux-amd64.tar.gz" | sha256sum -c -
  tar -xzf pianke-v1.0.0-rc.4-linux-amd64.tar.gz
  printf '%s\n' 'fixture-password' | ./pianke-*-amd64/pianke -data upgrade -init-owner fixture
  docker run --rm -d --name upgrade-check --user "$(id -u):$(id -g)" -v "$work/upgrade:/data" -p 127.0.0.1:5231:5231 "$TEST_IMAGE"
  curl --retry 8 --retry-connrefused -fsS -H "Origin: $base" -H 'Content-Type: application/json' -d '{"name":"fixture","password":"fixture-password"}' "$base/api/login" >/dev/null
  docker stop upgrade-check
  echo 'PASS Compose first run, permissions, restart, recreation, HTTPS host and rc.4 account upgrade'
)
node tests/smoke.mjs
node tests/proxy.mjs ./tests/container-cli.sh
