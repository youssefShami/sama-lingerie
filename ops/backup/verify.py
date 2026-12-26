#!/usr/bin/env python3
"""Verify every file in an isolated restored backup against its manifest."""
import hashlib
import json
import pathlib
import sys


def verify(root):
    manifest = json.loads((root / 'manifest.json').read_text())
    if manifest.get('format') != 1 or not isinstance(manifest.get('files'), list):
        raise ValueError('Unsupported backup manifest')
    expected = set()
    for entry in manifest['files']:
        path = pathlib.PurePosixPath(entry['path'])
        if path.is_absolute() or '..' in path.parts or str(path) in expected:
            raise ValueError('Invalid manifest path')
        expected.add(str(path))
        file = root.joinpath(*path.parts)
        if not file.is_file() or not file.resolve().is_relative_to(root.resolve()) or file.stat().st_size != entry['bytes']:
            raise ValueError(f'Missing or changed file: {path}')
        with file.open('rb') as handle:
            if hashlib.file_digest(handle, 'sha256').hexdigest() != entry['sha256']:
                raise ValueError(f'Checksum mismatch: {path}')
    actual = {p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p != root / 'manifest.json'}
    if actual != expected:
        raise ValueError('Archive contains unexpected or unlisted files')
    if 'store.dump' not in expected or 'database-contents.txt' not in expected:
        raise ValueError('Database archive is missing')
    print(f'Verified {len(expected)} files')


if __name__ == '__main__':
    verify(pathlib.Path(sys.argv[1]))
