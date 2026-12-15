#!/usr/bin/env python3
"""Extract only V2 map variables from an offline dotenv copy. Never source it."""
import argparse
import os
from pathlib import Path
import re

NAMES = ("AMAP_WEB_SERVICE_KEY", "AMAP_JS_API_KEY", "AMAP_JS_SECURITY_CODE",
         "TIANDITU_BROWSER_KEY")


def extract(source, dest, dry):
    keys = {}
    for line in source.read_text(encoding="utf-8-sig").splitlines():
        name, sep, raw = line.strip().removeprefix("export ").partition("=")
        name = name.strip()
        if name not in NAMES:
            continue
        value = raw.strip()
        if value[:1] in ('"', "'") and value.endswith(value[0]):
            value = value[1:-1]
        if not value:
            continue
        if not sep or name in keys or not re.fullmatch(r"[A-Za-z0-9_-]{8,256}", value):
            raise SystemExit("Invalid or repeated map setting: " + name)
        keys[name] = value
    if not keys:
        raise SystemExit("No supported map settings found")
    if not dry:
        if not dest:
            raise SystemExit("Choose a new private configuration path")
        fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="ascii") as out:
                for name, value in keys.items():
                    out.write(f"{name}={value}\n")
                out.flush()
                os.fsync(out.fileno())
        except BaseException:
            dest.unlink(missing_ok=True)
            raise
    for name in NAMES:
        print(name, "present" if name in keys else "absent")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("source", type=Path)
    cli.add_argument("--output", type=Path)
    cli.add_argument("--dry-run", action="store_true")
    args = cli.parse_args()
    extract(args.source, args.output, args.dry_run)
