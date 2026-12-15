"""Collect redistributable dependency notices from the installed versions."""
import json
from pathlib import Path
import shutil
import subprocess
import sys


def go(*args):
    return subprocess.check_output(["go", *args], text=True).strip()


def collect(name, directory):
    destination = root / name
    destination.mkdir(parents=True, exist_ok=True)
    texts = [p for p in directory.iterdir() if p.is_file()
             and p.name.lower().startswith(("license", "copying", "notice"))]
    if not texts:
        raise ValueError(f"no license for {name}")
    for src in texts:
        shutil.copyfile(src, destination / src.name)


root = Path(sys.argv[1])
collect("go-runtime", Path(go("env", "GOROOT")))
modules = go("list", "-deps", "-f",
             "{{if .Module}}{{if not .Module.Main}}{{.Module.Path}}@{{.Module.Version}} {{.Module.Dir}}{{end}}{{end}}",
             "./cmd/pianke")
for line in sorted(set(modules.splitlines())):
    if line:
        module, path = line.split(" ", 1)
        collect("go/" + module, Path(path))

seen = set()


def frontend(base):
    pkg = json.loads((base / "package.json").read_text())
    key = pkg["name"] + "@" + pkg["version"]
    if key in seen:
        return
    seen.add(key)
    if base != Path("."):
        collect("npm/" + key, base)
    for name in pkg.get("dependencies", {}):
        for parent in (base, *base.parents):
            path = parent / "node_modules" / name
            if (path / "package.json").is_file():
                frontend(path.resolve())
                break
        else:
            raise ValueError(f"missing dependency: {name}")


frontend(Path("."))
