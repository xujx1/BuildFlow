"""Assemble an desktop release from a verified local package and pinned runtimes."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import plistlib
import shutil
import subprocess
import tarfile
import tempfile
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / '.local/mac-deps'
VERSION = json.loads((HERE.parent / 'package.json').read_text())['version']
if not re.fullmatch(r'2[.]0[.]0-rc[.][1-9][0-9]*', VERSION):
    raise ValueError('Expected a 2.0.0 release candidate')
OUTPUT = HERE.parent / 'candidates' / ('desktop-' + VERSION)
HASHES = {name: digest for digest, name in
          (line.split() for line in (HERE / 'SHA256SUMS').read_text().splitlines())}


def digest(path):
    with path.open('rb') as f:
        h = hashlib.sha256()
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
        return h.hexdigest()


def dependency(name):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        if name.startswith('node-'):
            url = 'https://nodejs.org/dist/v24.24.0/' + name
        elif name == 'py-licenses.tar.gz':
            url = 'https://codeload.github.com/astral-sh/python-build-standalone/tar.gz/refs/tags/20261215'
        else:
            url = 'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/' + name
        with tempfile.TemporaryDirectory(dir=CACHE) as d:
            tmp = Path(d) / name
            subprocess.run(['curl', '-qfsSL', '--retry', '3', '--proto', '=https', '-o', tmp, url], check=True)
            if digest(tmp) != HASHES[name]:
                raise ValueError(name)
            tmp.rename(path)
    if path.is_symlink() or digest(path) != HASHES[name]:
        raise ValueError(name)
    return path


def extract(name, target, select):
    with tarfile.open(dependency(name), 'r|gz') as archive:
        for member in archive:
            if not member.isfile():
                continue
            rel = select(Path(member.name))
            if not rel:
                continue
            if rel.is_absolute() or '..' in rel.parts:
                raise ValueError(rel)
            path = target / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open('xb') as f:
                shutil.copyfileobj(archive.extractfile(member), f)
            path.chmod(0o755 if rel.parent == Path('bin') else 0o644)


def python_file(path):
    if path.as_posix() == 'python/bin/python3.12':
        return Path('bin/python3')
    if path.parts[:3] != ('python', 'lib', 'python3.12'):
        return None
    if path.parts[3] in {'ensurepip', 'site-packages', 'idlelib', 'tkinter', 'turtledemo', 'config-3.12-darwin'}:
        return None
    if path.name.startswith('_tkinter.') or path.suffix not in ('.py', '.so', '.txt'):
        return None
    return path.relative_to('python')


def build(arch, directory):
    app = directory / 'BuildFlow.app'
    contents = app / 'Contents'
    resources = contents / 'Resources'
    root = resources / 'BuildFlow'
    runtime = root / 'plugins/buildflow/runtime'
    tools = runtime / 'portable'
    executable = contents / 'MacOS/BuildFlow'
    executable.parent.mkdir(parents=True)
    archive = HERE.parent / 'candidates' / VERSION / f'BuildFlow-{VERSION}.zip'
    sums = archive.with_name('SHA256SUMS').read_text().splitlines()
    if archive.is_symlink() or f'{digest(archive)}  {archive.name}' not in sums:
        raise ValueError('Rebuild the base archive with npm run release:local')
    with ZipFile(archive) as package:
        manifest = json.loads(package.read('BuildFlow/plugins/buildflow/.codex-plugin/plugin.json'))
        if manifest['version'] != VERSION:
            raise ValueError('Desktop and plugin versions differ')
        package.extractall(resources)
    shutil.copyfile(HERE / 'install.py', resources / 'install.py')
    shutil.copyfile(HERE / 'bf', runtime / 'scripts/bf')
    skill = root / 'plugins/buildflow/skills/buildflow/SKILL.md'
    token = 'python3 "$RUNTIME/scripts/bf.py"'
    text = skill.read_text()
    if text.count(token) != 2:
        raise ValueError('Unexpected plugin entry points')
    skill.write_text(text.replace(token, '/bin/sh "$RUNTIME/scripts/bf"'))
    cpu = 'arm64' if arch == 'arm64' else 'x64'
    pycpu = 'aarch64' if arch == 'arm64' else 'x86_64'
    extract(f'node-v24.24.0-darwin-{cpu}.tar.gz', tools, lambda p:
            {'bin/node': Path('bin/node'), 'LICENSE': Path('licenses/Node.txt')}.get('/'.join(p.parts[1:])))
    extract(f'cpython-3.12.16+20261215-{pycpu}-apple-darwin-install_only_stripped.tar.gz', tools, python_file)
    extract('py-licenses.tar.gz', tools / 'licenses', lambda p:
            Path(p.name) if len(p.parts) == 2 and p.name.startswith('LICENSE') else None)
    for path in [root, root/'plugins/buildflow']:
        notices = path / 'THIRD_PARTY.md'
        notices.write_text(notices.read_text().replace('Node.js, Python, Chrome,',
            'Node.js 24.24.0 and CPython 3.12.16 (python-build-standalone 20261215) are bundled in the desktop app. See the plugin’s runtime/portable/licenses directory. Chrome,'))
    for binary in ['python3', 'node']:
        subprocess.run(['lipo', tools / 'bin' / binary, '-verify_arch', arch], check=True)
    info = dict(CFBundleIdentifier='org.buildflow.desktop', CFBundleName='BuildFlow',
                CFBundleExecutable='BuildFlow', CFBundlePackageType='APPL', CFBundleVersion='2.0.' + VERSION.split('.')[-1],
                BuildFlowVersion=VERSION,
                CFBundleShortVersionString='2.0.0', LSMinimumSystemVersion='14.0',
                CFBundleDevelopmentRegion='en', CFBundleLocalizations=['en', 'zh-Hans'],
                NSHighResolutionCapable=True)
    (contents / 'Info.plist').write_bytes(plistlib.dumps(info))
    subprocess.run(['swiftc', '-target', arch+'-apple-macosx14.0', '-framework', 'AppKit',
                    HERE / 'main.swift', '-o', executable], check=True)
    subprocess.run(['codesign', '--force', '--sign', '-', app], check=True)
    subprocess.run(['codesign', '--verify', '--strict', '--deep', app], check=True)
    return app


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('arch', choices=['arm64', 'x86_64'])
    arch = parser.parse_args().arch
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as stage:
        folder = Path(stage)
        app = build(arch, folder)
        name = f'BuildFlow-{VERSION}-macOS-{arch}.zip'
        package = folder / name
        subprocess.run(['ditto', '-c', '-k', '--norsrc', '--keepParent', app, package], check=True)
        package.replace(OUTPUT / name)
        print(digest(OUTPUT / name), name)
