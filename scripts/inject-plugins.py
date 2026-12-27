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
  * replaces the prebuilt bridge under `opt/dsh-go/dsh-go-bridge/lib/` with the
    patched source tree (`runtime/bridge/dsh-go-bridge/` next to the flavor),
    adding bridge files the prebuilt rootfs does not carry yet, and the engine's
    bundled deletion seam with `runtime/session-deletion/core.mjs`,
  * bumps `runtimeVersion` (so upgraded devices re-extract this rootfs) in the
    manifest and in the rootfs `etc/dsh-app/runtime.json`,
  * rewrites the derived fields of `assets/runtime/manifest.json`.

Running it twice is a no-op: the manifest records `preinstalledPlugins` and
the patched bridge digest.
"""

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGIN_NAMES = ("dsh-go-model-organizer", "local-skill-manager")
PLUGINS_DIR = ROOT / "plugins"
TARGET_DIR = "opt/dsh-go/plugins"
MAGPIE_TARGET = "opt/dsh-go/magpie/magpie"
MAGPIE_BUN_TARGET = "opt/dsh-go/magpie/bun"
OVERLAY = "etc/dsh-app/dsh-web.patch.yml"
BRIDGE_PREFIX = "opt/dsh-go/dsh-go-bridge"
ENGINE_DELETION = "opt/dsh/node_modules/@deepseek-ai/dsh-session-persistence-jsonl/lib/dsh-go-deletion.mjs"
ENGINE_COMPACTION = "opt/dsh/node_modules/@deepseek-ai/dsh-compaction-basic/lib/index.js"
RUNTIME_JSON = "etc/dsh-app/runtime.json"
PATCH_SUFFIX = "-r39"
# Bridge entry points that must come from the patched source tree (the agent
# backends under lib/agents and lib/vendor/agent-backends are collected too).
BRIDGE_ENTRY_FILES = (
    "lib/index.js",
    "lib/session-deletion.js",
    "lib/audit.js",
    "lib/magpie.js",
)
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


def bridge_source_dir(flavor):
    # <upstream>/runtime/out/arm64-v8a -> <upstream>/runtime/bridge/dsh-go-bridge
    candidate = flavor.resolve().parents[2] / "runtime" / "bridge" / "dsh-go-bridge"
    if not (candidate / "lib" / "agents").is_dir():
        raise SystemExit("inject-plugins: missing patched bridge source: %s" % candidate)
    return candidate


def bridge_files(source):
    out = {}
    for area in ("lib/agents", "lib/vendor/agent-backends"):
        base = source / area
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in (".js", ".mjs"):
                continue
            out[path.relative_to(source).as_posix()] = path.read_bytes()
    for rel in BRIDGE_ENTRY_FILES:
        path = source / rel
        if not path.is_file():
            raise SystemExit("inject-plugins: missing bridge source %s" % path)
        out[rel] = path.read_bytes()
    if not out:
        raise SystemExit("inject-plugins: no bridge files under %s" % source)
    return out


def engine_deletion_file(flavor):
    # <upstream>/runtime/out/arm64-v8a -> <upstream>/runtime/session-deletion/core.mjs
    candidate = flavor.resolve().parents[2] / "runtime" / "session-deletion" / "core.mjs"
    if not candidate.is_file():
        raise SystemExit("inject-plugins: missing deletion seam source: %s" % candidate)
    return candidate.read_bytes()


def engine_compaction_file(flavor):
    # <upstream>/runtime/out/arm64-v8a -> <upstream>/runtime/context-compaction/index.js
    candidate = flavor.resolve().parents[2] / "runtime" / "context-compaction" / "index.js"
    if not candidate.is_file():
        raise SystemExit("inject-plugins: missing context compaction engine source: %s" % candidate)
    return candidate.read_bytes()


def bridge_digest(files):
    digest = hashlib.sha256()
    for rel in sorted(files):
        digest.update(rel.encode("utf-8") + b"\0" + files[rel] + b"\0")
    return digest.hexdigest()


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
    args = list(argv[1:])
    bin_path = bun_path = None
    i = 0
    positional = []
    while i < len(args):
        a = args[i]
        if a in ("--magpie-bin", "--magpie-bun"):
            if i + 1 >= len(args):
                raise SystemExit("inject-plugins: %s needs a path" % a)
            if a == "--magpie-bin":
                bin_path = Path(args[i + 1])
            else:
                bun_path = Path(args[i + 1])
            i += 2
            continue
        positional.append(a)
        i += 1
    if len(positional) != 1:
        raise SystemExit(__doc__)
    flavor = Path(positional[0])
    magpie = bin_path.read_bytes() if bin_path else None
    if magpie is not None and not magpie.startswith(b"\x7fELF"):
        raise SystemExit("inject-plugins: --magpie-bin is not an ELF binary")
    bun = bun_path.read_bytes() if bun_path else None
    if bun is not None and not bun.startswith(b"\x7fELF"):
        raise SystemExit("inject-plugins: --magpie-bun is not an ELF binary")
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

    source = bridge_source_dir(flavor)
    bridge = bridge_files(source)
    bridge_sha = bridge_digest(bridge)
    engine_deletion = engine_deletion_file(flavor)
    engine_deletion_sha = hashlib.sha256(engine_deletion).hexdigest()
    engine_compaction = engine_compaction_file(flavor)
    engine_compaction_sha = hashlib.sha256(engine_compaction).hexdigest()
    bun_sha = hashlib.sha256(bun).hexdigest() if bun is not None else None
    if (list(manifest.get("preinstalledPlugins", [])) == list(PLUGIN_NAMES)
            and manifest.get("patchedBridge") == bridge_sha
            and manifest.get("patchedEngineDeletion") == engine_deletion_sha
            and manifest.get("patchedEngineCompaction") == engine_compaction_sha
            and (bun is None or manifest.get("magpieBunSha256") == bun_sha)
            and (magpie is None or manifest.get("magpieSha256") == hashlib.sha256(magpie).hexdigest())):
        print("inject-plugins: already injected (%s)" % ", ".join(PLUGIN_NAMES))
        return 0

    version = manifest.get("runtimeVersion", "")
    if not version:
        raise SystemExit("inject-plugins: manifest has no runtimeVersion")
    version = re.sub(r"-r\d+$", "", version) + PATCH_SUFFIX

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
    replaced = set()
    bridge_seen = 0
    engine_replaced = False
    compaction_replaced = False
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
                elif member.name == RUNTIME_JSON and member.isfile():
                    stream = tar_in.extractfile(member)
                    runtime = json.loads(stream.read().decode("utf-8"))
                    runtime["runtimeVersion"] = version
                    data = (json.dumps(runtime, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
                    member.size = len(data)
                    tar_out.addfile(member, io.BytesIO(data))
                elif member.name == ENGINE_DELETION:
                    member.size = len(engine_deletion)
                    tar_out.addfile(member, io.BytesIO(engine_deletion))
                    engine_replaced = True
                elif member.name == ENGINE_COMPACTION:
                    member.size = len(engine_compaction)
                    tar_out.addfile(member, io.BytesIO(engine_compaction))
                    compaction_replaced = True
                elif member.name.startswith(BRIDGE_PREFIX + "/") and member.isfile():
                    bridge_seen += 1
                    rel = member.name[len(BRIDGE_PREFIX) + 1:]
                    payload = bridge.get(rel)
                    if payload is None:
                        stream = tar_in.extractfile(member)
                        tar_out.addfile(member, stream)
                    else:
                        member.size = len(payload)
                        tar_out.addfile(member, io.BytesIO(payload))
                        replaced.add(rel)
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
            if bridge_seen == 0:
                raise SystemExit("inject-plugins: rootfs has no %s tree" % BRIDGE_PREFIX)
            # New bridge modules (audit.js, etc.) are not in the prebuilt
            # rootfs yet: append them next to the replaced files.
            for rel in sorted(set(bridge) - replaced):
                payload = bridge[rel]
                tar_out.addfile(file_info(BRIDGE_PREFIX + "/" + rel, len(payload)), io.BytesIO(payload))
                replaced.add(rel)
                counts["file"] += 1
                uncompressed += len(payload)
            if not engine_replaced:
                raise SystemExit("inject-plugins: rootfs is missing %s" % ENGINE_DELETION)
            if not compaction_replaced:
                raise SystemExit("inject-plugins: rootfs is missing %s" % ENGINE_COMPACTION)
            added_counts, added_size = add_plugins(tar_out)
            for key in counts:
                counts[key] += added_counts[key]
            uncompressed += added_size
            if magpie is not None or bun is not None:
                tar_out.addfile(dir_info("opt/dsh-go/magpie"))
                counts["dir"] += 1
            if magpie is not None:
                tar_out.addfile(file_info(MAGPIE_TARGET, len(magpie), mode=0o755), io.BytesIO(magpie))
                counts["file"] += 1
                uncompressed += len(magpie)
            if bun is not None:
                tar_out.addfile(file_info(MAGPIE_BUN_TARGET, len(bun), mode=0o755), io.BytesIO(bun))
                counts["file"] += 1
                uncompressed += len(bun)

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
    manifest["runtimeVersion"] = version
    manifest["patchedBridge"] = bridge_sha
    manifest["patchedEngineDeletion"] = engine_deletion_sha
    manifest["patchedEngineCompaction"] = engine_compaction_sha
    if magpie is not None:
        manifest["magpieBytes"] = len(magpie)
        manifest["magpieSha256"] = hashlib.sha256(magpie).hexdigest()
    if bun is not None:
        manifest["magpieBunBytes"] = len(bun)
        manifest["magpieBunSha256"] = bun_sha
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("inject-plugins: injected %s + %d bridge files (runtime %s)" % (", ".join(PLUGIN_NAMES), len(replaced), version))
    print("inject-plugins: rootfs %d bytes sha256=%s" % (rootfs_bytes, rootfs_sha))
    print("inject-plugins: tar %d bytes, entries %s" % (tar_bytes, counts))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
