#!/usr/bin/env bash
# Schedule with a private, pre-created backup root outside the live volume.
set -euo pipefail
umask 077
src=$(realpath -e "${1:?source volume required}")
root=$(realpath -e "${2:?backup root required}")
[[ -d "$root" && "$root/" != "$src/"* && "$src/" != "$root/"* ]]
exec 9>"$root/.backup.lock"
flock -n 9
prior=()
if [[ -L "$root/latest" ]]; then
  prev=$(realpath -e "$root/latest")
  [[ "$(dirname "$prev")" == "$root" ]]
  prior=(--previous "$prev")
elif [[ -e "$root/latest" ]]; then
  exit 1
fi
name=$(date -u +%Y%m%dT%H%M%SZ)
python3 "$(dirname "$0")/snapshot.py" online "$src" "$root/$name" "${prior[@]}"
ln -s "$name" "$root/.$name.latest"
mv -Tf "$root/.$name.latest" "$root/latest"
if [[ -n "${RESTIC_REPOSITORY:-}" ]]; then
  (cd "$root/$name" && restic backup --tag pianke pianke.db DATABASE.sha256 objects)
fi
