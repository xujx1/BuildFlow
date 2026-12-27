"""Install only after the user selects Install in the desktop app."""
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile

MARKET = 'buildflow-labs'
PLUGIN = 'buildflow@' + MARKET
ROOT = Path(__file__).resolve().parent / 'BuildFlow'
BIN = ROOT / 'plugins/buildflow/runtime/portable/bin'
VERSION = json.loads((ROOT / 'plugins/buildflow/.codex-plugin/plugin.json').read_text())['version']


def find_cli():
    for prefix in [Path('/Applications'), Path.home() / 'Applications']:
        for suffix in ['Codex.app/Contents/Resources/codex',
                       'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex']:
            candidate = prefix / suffix
            if candidate.is_file() and os.access(candidate, os.X_OK):
                return candidate
    return shutil.which('codex', path='/opt/homebrew/bin:/usr/local/bin')


def install(cli):
    if not cli:
        return 10
    home = Path.home().resolve()
    env = {k: os.environ[k] for k in ('HOME', 'TMPDIR', 'LANG', 'CODEX_HOME') if k in os.environ}
    env['PATH'] = str(BIN) + ':/usr/bin:/bin:/usr/sbin:/sbin'

    def call(*args):
        return subprocess.check_output([cli, 'plugin', *args], env=env, cwd=ROOT,
                                       timeout=75, stdin=subprocess.DEVNULL, text=True)

    def active():
        # The desktop CLI and older standalone CLIs share these columns.
        listing = call('list', '--marketplace', MARKET)
        return any(re.match(re.escape(PLUGIN) + r'\s+installed, enabled\s+' + re.escape(VERSION) + r'(?:\s|$)', line)
                   for line in listing.splitlines())

    # Keep the marketplace available if the downloaded app moves after installation.
    parent = home / 'Library/Application Support/BuildFlow'
    dest = parent / ('desktop-' + VERSION)
    listing = call('marketplace', 'list').strip()
    existing = []
    if listing != 'No plugin marketplaces in scope.':
        header, *rows = listing.splitlines()
        if header.split() != ['MARKETPLACE', 'ROOT']:
            return 12
        for row in rows:
            name, path = row.split(maxsplit=1)
            if name == MARKET:
                existing.append(Path(path).resolve())
    if existing and existing != [dest]:
        return 11
    if parent.is_symlink() or dest.is_symlink():
        return 12
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if parent.stat().st_uid != os.getuid() or parent.stat().st_mode & 0o022:
        return 12
    if not dest.exists():
        with tempfile.TemporaryDirectory(dir=parent) as stage:
            market = Path(stage) / 'market'
            for item in ('.agents', 'plugins'):
                shutil.copytree(ROOT / item, market / item)
            market.rename(dest)
    else:
        # A pre-existing local source must match the packaged files.
        for item in ('.agents', 'plugins'):
            for src in (ROOT / item).rglob('*'):
                local = dest / src.relative_to(ROOT)
                if local.is_symlink() or not local.exists() or (src.is_file() and local.read_bytes() != src.read_bytes()):
                    return 11
    if not existing:
        call('marketplace', 'add', str(dest))
    elif active():
        return 0
    call('add', PLUGIN)
    return 0 if active() else 12


if __name__ == '__main__':
    os.umask(0o077)
    try:
        raise SystemExit(install(find_cli()))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        raise SystemExit(12)
