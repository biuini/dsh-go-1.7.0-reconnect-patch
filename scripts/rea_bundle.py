"""Embed the pinned npm distribution including bundled dependencies. No npm scripts."""
import base64
import hashlib
import io
import tarfile
from pathlib import PurePosixPath
from urllib.request import urlopen

REA_DIR = 'opt/dsh-go/rea'
REA_SHA512 = 'cI5q3PhNHIhvpKtY3tqkIDcdfo79S2gcM3xtzzkkz1YYqEyfk7uvu20niLCqvMqyS4Eel03cEfxzg3xj8Ku4pg=='
REQUIRED = {'scripts/rea.mjs', 'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
            'node_modules/@lydell/node-pty-linux-arm64/pty.node',
            'node_modules/@napi-rs/lzma-linux-arm64-gnu/lzma.linux-arm64-gnu.node'}


def fetch():
    for registry in ('registry.npmjs.org', 'registry.npmmirror.com'):
        try:
            with urlopen(f'https://{registry}/rea-agents/-/rea-agents-7.2.0.tgz', timeout=90) as response:
                return response.read(64 << 20)
        except OSError:
            if registry == 'registry.npmmirror.com':
                raise


def add_rea(out, counts, dir_info, file_info):
    data = fetch()
    if hashlib.sha512(data).digest() != base64.b64decode(REA_SHA512):
        raise ValueError('rea-agents 7.2.0: SHA512 mismatch')
    dirs, files = set(), set()
    size = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode='r|gz') as src:
        for item in src:
            parts = PurePosixPath(item.name).parts
            if not item.isfile() or len(parts) < 2 or parts[0] != 'package' or '..' in parts:
                raise ValueError('unexpected npm entry: ' + item.name)
            rel = '/'.join(parts[1:])
            if rel in files:
                raise ValueError('duplicate entry: ' + rel)
            files.add(rel)
            for i in range(1, len(parts)):
                path = '/'.join((REA_DIR, *parts[1:i]))
                if path not in dirs:
                    dirs.add(path)
                    out.addfile(dir_info(path))
            mode = 0o755 if item.mode & 0o111 else 0o644
            out.addfile(file_info(REA_DIR + '/' + rel, item.size, mode), src.extractfile(item))
            size += item.size
    if REQUIRED - files:
        raise ValueError('incomplete REA package: ' + str(REQUIRED - files))
    counts['dir'] += len(dirs)
    counts['file'] += len(files)
    print(f'REA 7.2.0: {len(files)} files, {size} bytes, default off')
    return size
