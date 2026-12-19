#!/usr/bin/env python3
"""Preinstall the dsh-go native plugins into the arm64 runtime rootfs.

Usage:
    python3 scripts/inject-plugins.py <runtime-flavor-dir>

<runtime-flavor-dir> is the directory `tooling/check_runtime_bundle.py` checks,
for example `upstream/runtime/out/arm64-v8a` after the official APK's runtime
bundle has been extracted into it.  The script:

  * streams the official rootfs tar.xz through a new tar.xz (every unrelated
    member keeps its name, mode, owner, mtime and bytes),
  * adds `opt/dsh-go/plugins/<plugin>/` for each plugin under `plugins/`,
  * appends insert entries to `etc/dsh-app/dsh-web.patch.yml`,
  * rewrites the derived fields of `assets/runtime/manifest.json`.

Running it twice is a no-op: the manifest records `preinstalledPlugins`.
"""

import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGIN_NAMES = ("dsh-go-model-organizer", "local-skill-manager")
PLUGINS_DIR = ROOT / "plugins"
TARGET_DIR = "opt/dsh-go/plugins"
OVERLAY = "etc/dsh-app/dsh-web.patch.yml"
# 2026-12-20T00:00:00Z; keeps the injected members deterministic.
FIXED_MTIME = 1766188800
SKIP_DIRS = {"test", ".git", "data", "node_modules", "__pycache__"}
SKIP_SUFFIXES = (".bak", ".orig", ".tmp", ".log", ".pyc")


def sha256_file(path, chunk=1 << 20):
    digest = hashlib.sha256()
    with open(path, "rb") as stream:
        while True:
            block = stream.read(chunk)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def inject_overlay(text):
    present = [name for name in PLUGIN_NAMES if ("- id: %s" % name) in text]
    if len(present) == len(PLUGIN_NAMES):
        return text
    lines = text.splitlines(keepends=True)
    for index, line in enumerate(lines):
        if line.rstrip("\r\n") == "- insert:":
            missing = []
            for name in PLUGIN_NAMES:
                if name not in present:
                    missing.append("    - id: %s\n" % name)
                    missing.append("      name: /%s/%s/lib/index.js\n" % (TARGET_DIR, name))
            lines[index + 1:index + 1] = missing
            return "".join(lines)
    raise SystemExit("inject-plugins: %s has no top-level `- insert:` list" % OVERLAY)


def dir_info(name):
    info = tarfile.TarInfo(name)
    info.type = tarfile.DIRTYPE
    info.mode = 0o755
    info.uid = info.gid = 0
    info.uname = info.gname = "root"
    info.mtime = FIXED_MTIME
    return info


def file_info(name, size, mode=0o644):
    info = tarfile.TarInfo(name)
    info.size = size
    info.mode = mode
    info.uid = info.gid = 0
    info.uname = info.gname = "root"
    info.mtime = FIXED_MTIME
    return info


def plugin_files(name):
    base = PLUGINS_DIR / name
    if not (base / "package.json").is_file():
        raise SystemExit("inject-plugins: missing plugin package: %s" % base)
    out = []
    for path in sorted(base.rglob("*")):
        rel = path.relative_to(base)
        if any(part in SKIP_DIRS or part.startswith(".") for part in rel.parts):
            continue
        if not path.is_file():
            continue
        if path.name.endswith(SKIP_SUFFIXES):
            continue
        out.append((rel.as_posix(), path))
    return out


def add_plugins(tar_out):
    counts = {"dir": 0, "file": 0, "symlink": 0}
    size = 0

    def add_dir(path):
        nonlocal counts
        tar_out.addfile(dir_info(path))
        counts["dir"] += 1

    add_dir(TARGET_DIR)
    for name in PLUGIN_NAMES:
        base = TARGET_DIR + "/" + name
        add_dir(base)
        dirs = set()
        for rel, path in plugin_files(name):
            parts = rel.split("/")[:-1]
            cur = base
            for part in parts:
                cur += "/" + part
                if cur not in dirs:
                    dirs.add(cur)
                    add_dir(cur)
            data = path.read_bytes()
            tar_out.addfile(file_info(base + "/" + rel, len(data)), io.BytesIO(data))
            counts["file"] += 1
            size += len(data)
    return counts, size


def main(argv):
    if len(argv) != 2:
        raise SystemExit(__doc__)
    flavor = Path(argv[1])
    assets = flavor / "assets" / "runtime"
    manifest_path = assets / "manifest.json"
    if not manifest_path.is_file():
        raise SystemExit("inject-plugins: missing %s" % manifest_path)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("schema", 1) != 1:
        raise SystemExit("inject-plugins: only schema 1 rootfs bundles are supported")
    rootfs_name = manifest.get("rootfs")
    rootfs_path = assets / rootfs_name
    if not rootfs_path.is_file():
        raise SystemExit("inject-plugins: missing %s" % rootfs_path)

    if list(manifest.get("preinstalledPlugins", [])) == list(PLUGIN_NAMES):
        print("inject-plugins: already injected (%s)" % ", ".join(PLUGIN_NAMES))
        return 0

    expected_sha = manifest.get("rootfsSha256")
    expected_bytes = manifest.get("rootfsBytes")
    actual_sha = sha256_file(rootfs_path)
    if expected_sha and actual_sha != expected_sha:
        raise SystemExit("inject-plugins: rootfs sha256 mismatch: %s != %s" % (actual_sha, expected_sha))
    if expected_bytes and rootfs_path.stat().st_size != expected_bytes:
        raise SystemExit("inject-plugins: rootfs size mismatch")

    tmp_tar = rootfs_path.with_name(rootfs_path.name + ".plain.tmp")
    tmp_xz = rootfs_path.with_name(rootfs_path.name + ".new.tmp")
    counts = {"dir": 0, "file": 0, "symlink": 0}
    uncompressed = 0
    overlay_seen = False
    skipped_prefixes = tuple("%s/%s" % (TARGET_DIR, name) for name in PLUGIN_NAMES)

    try:
        with tarfile.open(rootfs_path, "r|xz") as tar_in, \
                tarfile.open(tmp_tar, "w", format=tarfile.GNU_FORMAT) as tar_out:
            for member in tar_in:
                if member.name in skipped_prefixes or member.name.startswith(tuple(p + "/" for p in skipped_prefixes)):
                    continue
                if member.name == OVERLAY:
                    stream = tar_in.extractfile(member)
                    if stream is None:
                        raise SystemExit("inject-plugins: %s is not a regular file" % OVERLAY)
                    text = stream.read().decode("utf-8")
                    data = inject_overlay(text).encode("utf-8")
                    member.size = len(data)
                    tar_out.addfile(member, io.BytesIO(data))
                    overlay_seen = True
                else:
                    stream = tar_in.extractfile(member) if member.isfile() else None
                    tar_out.addfile(member, stream)
                if member.isdir():
                    counts["dir"] += 1
                elif member.isfile():
                    counts["file"] += 1
                    uncompressed += member.size
                elif member.issym():
                    counts["symlink"] += 1
            if not overlay_seen:
                raise SystemExit("inject-plugins: %s not found in rootfs" % OVERLAY)
            added_counts, added_size = add_plugins(tar_out)
            for key in counts:
                counts[key] += added_counts[key]
            uncompressed += added_size

        tar_bytes = tmp_tar.stat().st_size
        tar_sha = sha256_file(tmp_tar)

        xz = shutil.which("xz")
        if xz:
            with open(tmp_xz, "wb") as out:
                subprocess.run([xz, "-T0", "-6", "-c", str(tmp_tar)], stdout=out, check=True)
        else:
            import lzma
            with lzma.open(tmp_xz, "wb", preset=6) as out, open(tmp_tar, "rb") as stream:
                shutil.copyfileobj(stream, out, 1 << 20)

        rootfs_bytes = tmp_xz.stat().st_size
        rootfs_sha = sha256_file(tmp_xz)
        os.replace(tmp_xz, rootfs_path)
    finally:
        for leftover in (tmp_tar, tmp_xz):
            try:
                leftover.unlink()
            except FileNotFoundError:
                pass

    manifest["rootfsBytes"] = rootfs_bytes
    manifest["rootfsSha256"] = rootfs_sha
    manifest["tarBytes"] = tar_bytes
    manifest["tarSha256"] = tar_sha
    manifest["uncompressedBytes"] = uncompressed
    manifest["entries"] = counts
    manifest["preinstalledPlugins"] = list(PLUGIN_NAMES)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("inject-plugins: injected %s" % ", ".join(PLUGIN_NAMES))
    print("inject-plugins: rootfs %d bytes sha256=%s" % (rootfs_bytes, rootfs_sha))
    print("inject-plugins: tar %d bytes, entries %s" % (tar_bytes, counts))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
