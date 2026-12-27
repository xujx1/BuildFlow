"""Exercise the shipping desktop archive with an isolated Codex home and no developer PATH."""
from pathlib import Path
from contextlib import contextmanager
from tempfile import TemporaryDirectory
import json
import plistlib
import platform
import re
import subprocess
import urllib.request
import selectors

HERE = Path(__file__).resolve().parent
ARCH = platform.machine()
VERSION = json.loads((HERE.parent / 'package.json').read_text())['version']
ARCHIVE = HERE.parent / f'candidates/desktop-{VERSION}/BuildFlow-{VERSION}-macOS-{ARCH}.zip'


def check(home):
    home = home.resolve()
    env = dict(HOME=str(home), CODEX_HOME=str(home / '.codex'), PATH='/usr/bin:/bin',
               CODEX_THREAD_ID='synthetic-macos-test', LANG='en_US.UTF-8')
    (home/'.codex').mkdir()
    project = home / 'Reading Project'
    project.mkdir()
    subprocess.run(['ditto', '-x', '-k', ARCHIVE, home], check=True)
    app = home / 'BuildFlow.app'
    subprocess.run(['codesign', '--verify', '--strict', '--deep', app], check=True)
    assert plistlib.loads((app / 'Contents/Info.plist').read_bytes())['BuildFlowVersion'] == VERSION
    resources = app / 'Contents/Resources'
    runtime = resources / 'BuildFlow/plugins/buildflow/runtime'
    python = runtime / 'portable/bin/python3'

    def run(*cmd, check=True):
        return subprocess.run(cmd, env=env, cwd=project, text=True, check=check, stdout=subprocess.PIPE, timeout=180)

    def bf(path, *args):
        return ['/bin/sh', path / 'scripts/bf', *args]

    @contextmanager
    def serve(path, *args):
        p = subprocess.Popen(bf(path, *args), cwd=project, env=env, stdout=subprocess.PIPE, text=True)
        try:
            with selectors.DefaultSelector() as sel:
                sel.register(p.stdout, selectors.EVENT_READ)
                assert sel.select(110), 'startup timed out'
                url = p.stdout.readline().strip()
            assert re.fullmatch('http://127[.]0[.]0[.]1:[0-9]+/(dev)?', url), url
            assert urllib.request.urlopen(url, timeout=10).status == 200
            yield lambda: json.load(urllib.request.urlopen(url.removesuffix('dev') + 'v1/runs', timeout=10))['runs']
        finally:
            p.terminate()
            p.wait(timeout=10)

    assert '3.12.16' in run(python, '--version').stdout
    assert 'SQLite ready · Node v24.24.0' in run(*bf(runtime, 'doctor')).stdout
    with serve(runtime, 'demo') as rows:
        assert len(rows()) == 3
    assert not (home/'.buildflow-local').exists()
    print('PASS portable demo and shutdown', flush=True)
    install = [python, '-IB', resources / 'install.py']
    run(*install)
    run(*install)
    plugin = home / f'.codex/plugins/cache/buildflow-labs/buildflow/{VERSION}'
    assert '/bin/sh "$RUNTIME/scripts/bf"' in (plugin/'skills/buildflow/SKILL.md').read_text()
    assert 'SQLite ready' in run(*bf(plugin/'runtime', 'doctor')).stdout
    print('PASS plugin installation, second click and installed runtime', flush=True)
    with serve(runtime, 'serve', '--root', project, '--project', 'Reading') as rows:
        assert not rows()
        command = bf(plugin/'runtime', 'run', '--project', 'Reading', 'start',
                     '--skill', 'buildflow', '--goal', '记录示例阅读进度', '--product', 'c')
        first = json.loads(run(*command).stdout)
        assert first['reason'] == 'review'
        assert [x['run'] for x in rows()] == [first['run']]
    with serve(runtime, 'serve', '--root', project, '--project', 'Reading') as rows:
        assert len(rows()) == 1
    print('PASS project dashboard, plugin event and restart', flush=True)
    market = home / f'Library/Application Support/BuildFlow/desktop-{VERSION}'
    manifest = market / '.agents/plugins/marketplace.json'
    changed = manifest.read_text() + chr(10)
    manifest.write_text(changed)
    assert run(*install, check=False).returncode == 11
    assert manifest.read_text() == changed
    # A malformed manifest is refused by Codex before it returns any market roots.
    manifest.write_text('{}')
    result = subprocess.run(install, cwd=project, env=env, capture_output=True, timeout=100)
    assert result.returncode == 12 and manifest.read_text() == '{}'
    print('PASS conflicting and malformed sources left intact')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='BuildFlow Mac ') as tmp:
        check(Path(tmp))
