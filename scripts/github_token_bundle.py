"""Pinned source-only distribution of dsh-go-github-token (MIT)."""
import base64
import hashlib
import io
import json
import tarfile
from pathlib import PurePosixPath
from urllib.request import urlopen

NAME = 'dsh-go-github-token'
VERSION = '0.4.0'
SHA512 = 'XcXgtrW6afpr0SiX/mHw7smJTTIfpdtFCVjIVLTbzEMRc49sEj39HhfdFNH+fN/7aOCLVQ7EVu6TdBDpVrlJfQ=='
REQUIRED = {'LICENSE', 'package.json', 'lib/index.js', 'cordis.patch.yml',
            'locale/en.json', 'locale/zh.json', 'README.md', 'README.zh-CN.md'}


def fetch():
    for registry in ('registry.npmjs.org', 'registry.npmmirror.com'):
        try:
            with urlopen(f'https://{registry}/{NAME}/-/{NAME}-{VERSION}.tgz', timeout=45) as response:
                return response.read(2 << 20)
        except OSError:
            if registry == 'registry.npmmirror.com':
                raise


def package_files(data):
    if hashlib.sha512(data).digest() != base64.b64decode(SHA512):
        raise ValueError('GitHub token plugin: SHA512 mismatch')
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as src:
        for entry in src:
            parts = PurePosixPath(entry.name).parts
            if not entry.isfile() or len(parts) < 2 or parts[0] != 'package' or '..' in parts:
                raise ValueError('invalid GitHub token npm entry: ' + entry.name)
            path = '/'.join(parts[1:])
            if path in files:
                raise ValueError('duplicate GitHub token entry: ' + path)
            files[path] = src.extractfile(entry).read()
    if not all(files.get(key) for key in REQUIRED):
        raise ValueError('incomplete GitHub token plugin package')
    pkg = json.loads(files['package.json'])
    if (pkg['name'], pkg['version'], pkg['main']) != (NAME, VERSION, 'lib/index.js'):
        raise ValueError('unexpected GitHub token plugin manifest')
    return files
