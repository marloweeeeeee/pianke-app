"""Pianke volume backup and restore. Trusted local directories only."""
import argparse
import ctypes
import fcntl
import hashlib
import os
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile
from contextlib import closing


def digest(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("expected a regular file")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sync(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def publish(stage, destination):
    # Atomic Linux RENAME_NOREPLACE, even if another job races publication.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renameat2(-100, os.fsencode(stage), -100, os.fsencode(destination), 1):
        raise OSError(ctypes.get_errno(), "cannot publish snapshot")


def snapshot(source, destination, restore, previous=None):
    database = source / "pianke.db"
    objects = source / "objects"
    if database.is_symlink() or objects.is_symlink() or not objects.is_dir():
        raise ValueError("invalid source volume")
    if destination.exists() or destination.is_symlink() or source in destination.parents:
        raise ValueError("choose a new path outside the source")
    if previous:
        prior = previous / "objects"
        if (restore or prior.is_symlink() or not prior.is_dir()
                or previous == source or not (previous / "DATABASE.sha256").is_file()
                or previous in destination.parents):
            raise ValueError("expected a separate prior snapshot")
    if restore:
        expected = (source / "DATABASE.sha256").read_text().strip()
        if digest(database) != expected or any(source.glob("pianke.db-*")):
            raise ValueError("snapshot database changed")
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        stage = Path(temp)
        db = stage / "pianke.db"
        media = stage / "objects"
        media.mkdir()
        uri = database.as_uri() + ("?immutable=1&mode=ro" if restore else "?mode=ro")
        with closing(sqlite3.connect(uri, uri=True)) as src, closing(sqlite3.connect(db)) as out:
            src.backup(out)
            if out.execute("PRAGMA user_version").fetchone()[0] not in (1, 2, 3):
                raise ValueError("unsupported schema")
            if out.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or out.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("invalid database")
            if out.execute("SELECT count(*) FROM owner").fetchone() != (1,):
                raise ValueError("missing owner")
            out.execute("PRAGMA journal_mode=DELETE")
            out.execute("PRAGMA secure_delete=ON")
            out.execute("DELETE FROM session")
            out.commit()
            out.execute("VACUUM")
            for uid, path, size, checksum in out.execute("SELECT uid,path,size,sha256 FROM media"):
                if uid != path or not re.fullmatch("[A-Za-z0-9_-]+", uid):
                    raise ValueError("invalid object path")
                original = objects / path
                target = media / path
                if original.is_symlink() or not original.is_file():
                    raise ValueError("missing original")
                # Never link live files. Only immutable, verified older backups
                # may share storage. A damaged prior file fails the job loudly.
                if previous and (prior / path).exists():
                    old = prior / path
                    if old.is_symlink() or old.samefile(original) or digest(original) != checksum:
                        raise ValueError("invalid prior or current object")
                    os.link(old, target, follow_symlinks=False)
                else:
                    shutil.copyfile(original, target)
                if target.stat().st_size != size or digest(target) != checksum:
                    raise ValueError("object verification failed")
                sync(target)
        sync(media)
        sync(db)
        if not restore:
            marker = stage / "DATABASE.sha256"
            marker.write_text(digest(db) + "\n")
            sync(marker)
        sync(stage)
        if destination.exists():
            raise FileExistsError(destination)
        publish(stage, destination)
        sync(destination.parent)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["backup", "online", "restore"])
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--previous", type=Path, help="reuse immutable originals from a prior snapshot on the same filesystem")
    args = parser.parse_args()
    os.umask(0o077)
    source = args.source.resolve(strict=True)
    lock = os.open(source, os.O_RDONLY | os.O_DIRECTORY)
    # Online mode reads SQLite via backup(), then verifies every immutable
    # original. Concurrent removal causes a failed job, never a partial snapshot.
    if args.mode != "online":
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    target = args.destination.parent.resolve(strict=True) / args.destination.name
    snapshot(source, target, args.mode == "restore",
             args.previous.resolve(strict=True) if args.previous else None)
