"""Archive only approved, committed source files. Run at the repository root."""
import gzip
import io
from pathlib import Path
import subprocess
import sys
import tarfile


def git(*args):
    return subprocess.check_output(["git", *args])


def archive(output):
    entries = {}
    for row in git("ls-tree", "-rz", "HEAD").split(b"\0"):
        if row:
            info, name = row.decode().split("\t", 1)
            entries[name] = info.split()[0]
    names = git("show", "HEAD:scripts/source-files.txt").decode().splitlines()
    if len(names) != len(set(names)):
        raise ValueError("duplicate source file")
    for path in entries:
        if (path.startswith(("internal/", "cmd/", "deploy/", "scripts/", "tests/", "web/"))
                and path not in names):
            raise ValueError(f"review new source before packaging: {path}")
    with gzip.GzipFile(filename="", fileobj=output, mode="wb", mtime=0) as gz, tarfile.open(
            fileobj=gz, mode="w") as tar:
        for name in names:
            if not name or Path(name).is_absolute() or ".." in Path(name).parts:
                raise ValueError("unsafe source path")
            override = "release/" + name
            src = override if override in entries else name
            mode = entries[src]
            if mode not in ("100644", "100755"):
                raise ValueError(f"expected regular file: {name}")
            data = git("show", "HEAD:" + src)
            entry = tarfile.TarInfo("pianke/" + name)
            entry.mode = int(mode[-3:], 8)
            entry.size = len(data)
            tar.addfile(entry, io.BytesIO(data))


if __name__ == "__main__":
    archive(sys.stdout.buffer)
