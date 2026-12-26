"""Run a private, local BuildFlow instance from source or an unpacked distribution."""
import argparse
import hashlib
import json
import subprocess
import os
from pathlib import Path
import re
import secrets
import sys

BASE = Path(__file__).resolve().parents[1]
RUNTIME = BASE / 'plugins/buildflow/runtime'
if not RUNTIME.is_dir():
    RUNTIME = BASE


def private(path):
    path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    if path.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
        sys.exit('Expected an owner-only BuildFlow directory')
    return path


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('action', choices=['demo', 'serve', 'run', 'doctor'])
    parser.add_argument('--root', type=Path, default=Path.cwd())
    parser.add_argument('--project')
    split = 2
    while split < len(sys.argv) and sys.argv[split] in ('--root', '--project'):
        split += 2
    args, rest = parser.parse_args(sys.argv[1:split]), sys.argv[split:]
    if rest and args.action != 'run':
        parser.error('Unexpected arguments')
    env = {k: os.environ[k] for k in ('HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'CODEX_THREAD_ID') if k in os.environ}
    env['no_proxy'] = '127.0.0.1'
    node = ['node', str(RUNTIME / 'server/standalone.mjs')]
    if args.action in ('demo', 'doctor'):
        os.execvpe('node', node + [args.action], env)
    if not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,55}', args.project or ''):
        parser.error('Give --project an alphanumeric project code')
    root = args.root.resolve(strict=True)
    local = root / '.local'
    if not root.is_dir() or local.is_symlink() or any((local / f).exists() for f in
            ('approved.json', 'knowledge.json', 'openspec.json')):
        sys.exit('Use a local-only project directory without external integrations')
    identity = hashlib.sha256(os.fsencode(root) + b'\0' + args.project.encode()).hexdigest()
    profile = private(private(Path.home() / '.buildflow-local') / identity)
    keyfile = profile / 'key'
    if args.action == 'serve' and not keyfile.exists():
        with keyfile.open('x') as f:
            f.write(secrets.token_hex(32))
    if not keyfile.exists():
        sys.exit('Start serve first')
    if keyfile.is_symlink() or keyfile.stat().st_mode & 0o077:
        sys.exit('Unsafe key permissions')
    key = keyfile.read_text()
    if not re.fullmatch('[0-9a-f]{64}', key):
        sys.exit('Invalid local key')
    env['BF_KEY'] = key
    if args.action == 'serve':
        os.execvpe('node', node + ['serve', str(profile), args.project], env)
    if not rest or rest[0].startswith('-') or not env.get('CODEX_THREAD_ID'):
        parser.error('An explicit engine command and the current Codex thread are required')
    port = (profile / 'port').read_text()
    if not port.isdecimal() or not 0 < int(port) <= 65535:
        sys.exit('Restart serve')
    env.update(BF_URL='http://127.0.0.1:' + port, BF_FOREGROUND='1')
    os.chdir(root)
    command = [sys.executable, '-EB', str(RUNTIME / 'client/engine.py'),
               '--root', str(root), '--project', args.project]
    result = subprocess.run(command + rest, env=env, stdout=subprocess.PIPE)
    if result.stdout:
        view = json.loads(result.stdout)
        # Foreground mode queues events without spawning a sender. Only flush this run.
        if isinstance(view, dict) and view.get('run') and view.get('delivery', {}).get('pending'):
            sent = subprocess.run(command + ['flush-site', view['run']], env=env,
                                  stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
            if sent.stdout:
                view['delivery'] = json.loads(sent.stdout)
        print(json.dumps(view, ensure_ascii=False, indent=2))
    sys.exit(result.returncode)


if __name__ == '__main__':
    main()
