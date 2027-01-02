"""Pinned MIT release of Ran Scope. Never execute npm lifecycle scripts."""
import base64
import hashlib
import io
import json
import tarfile
from pathlib import PurePosixPath
from urllib.request import urlopen

NAME = 'dsh-ran-scope'
VERSION = '0.2.3'
SHA512 = 'Y6kddSpv4BgQ5b+AkTICU2bPPFm81nhPawHdzWvATzaScWUJSqt4iARuXCafkx7djZzD3YsIR/OKyZFDYwSw0Q=='
REQUIRED = {'LICENSE', 'package.json', 'lib/index.js', 'lib/adapters/dsh/index.js',
            'lib/adapters/dsh/panels.js', 'client.js', 'icon.png', 'cordis.patch.yml'}


def fetch():
    for registry in ('registry.npmjs.org', 'registry.npmmirror.com'):
        try:
            url = f'https://{registry}/{NAME}/-/{NAME}-{VERSION}.tgz'
            with urlopen(url, timeout=45) as response:
                return response.read(2 << 20)
        except OSError:
            if registry == 'registry.npmmirror.com':
                raise


def package_files(data):
    if hashlib.sha512(data).digest() != base64.b64decode(SHA512):
        raise ValueError('Ran Scope: SHA512 mismatch')
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as src:
        for entry in src:
            parts = PurePosixPath(entry.name).parts
            if not entry.isfile() or len(parts) < 2 or parts[0] != 'package' or '..' in parts:
                raise ValueError('invalid npm entry: ' + entry.name)
            path = '/'.join(parts[1:])
            if path in files:
                raise ValueError('duplicate npm entry: ' + path)
            files[path] = src.extractfile(entry).read()
    if not all(files.get(key) for key in REQUIRED):
        raise ValueError('incomplete Ran Scope package')
    pkg = json.loads(files['package.json'])
    if (pkg['name'], pkg['version'], pkg['main']) != (NAME, VERSION, 'lib/index.js'):
        raise ValueError('unexpected Ran Scope manifest')
    print(f'{NAME}@{VERSION}: {len(files)} files, SHA512 verified')
    return files
