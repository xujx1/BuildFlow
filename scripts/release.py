"""Assemble local candidate archives. Never publish or include a checkout."""
import base64
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'client'))
import installer

MANIFEST = 'distribution/source-files.txt'
PLUGIN = 'plugins/buildflow/'
PRIVATE = re.compile(rb'(?i)(?<![a-z0-9])(?:sk-(?:lf-|proj-)?|pk-lf-|github_pat_|gh[pousr]_)[a-z0-9_-]{20,}'
                     rb'|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|/(?:Users|home)/[\w.-]+/'
                     rb'|(?:secret_key|password|api_key)["\']?\s*[:=]\s*["\'][\w-]{20,}'
                     rb'|(?:codex://threads/|jp\.cloud\.langfuse\.com/project/)[a-z0-9-]{15,}')
HOST = re.compile(rb'(?i)(?<![\w.-])([\w.-]{1,253})\.(?:chatgpt\.site|feishu\.cn)\b')


def validate(name, data):
    path = Path(name)
    if (path.is_absolute() or str(path) != name or '\\' in name or '..' in path.parts
            or name != '.gitignore' and any(p.startswith(('.git', '.local', '.env', '.openai', '.codex/', '.dev.vars'))
                   or p in ('.codex', '.buildflow', '__pycache__') for p in path.parts)
            or path.suffix in ('.db', '.sqlite', '.log', '.pem', '.key', '.pyc')):
        raise ValueError('Excluded path: ' + name)
    # The pinned browser library contains the Docker example for its pwuser account.
    if name.endswith('node_modules/playwright-core/lib/coreBundle.js'):
        data = data.replace(b'/home/' + b'pwuser/', b'')
    if PRIVATE.search(data):
        raise ValueError('Sensitive content: ' + name)
    for host in HOST.findall(data):
        if not (name.startswith('test/') and host in
                (b'example', b'first', b'foreign', b'my', b'private', b'second', b'test')):
            raise ValueError('Personal host: ' + name)


def read(name):
    validate(name, b'')
    file = ROOT / name
    if file.resolve() != file or not file.is_file() or file.stat().st_nlink != 1:
        raise ValueError('Untrusted source: ' + name)
    data = file.read_bytes()
    validate(name, data)
    return data


def notices(lock):
    chunks = []
    for path, meta in sorted(lock['packages'].items()):
        if not path or meta.get('dev'):
            continue
        if meta['license'] not in ('MIT', 'ISC', 'BSD-3-Clause'):
            raise ValueError('Review dependency: ' + path)
        if json.loads(read(path + '/package.json'))['version'] != meta['version']:
            raise ValueError('Use npm ci')
        file = next((ROOT / path).glob('LICENSE*'))
        chunks.append(path[13:] + ' ' + meta['version'] + '\n' + read(str(file.relative_to(ROOT))).decode())
    return '\n\n'.join(chunks).encode()


def bundle(folder, name, files):
    path = folder / (name + '.zip')
    with ZipFile(path, 'w') as z:
        for key, data in sorted(files.items()):
            validate(key, data)
            entry = ZipInfo('BuildFlow/' + key, (2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (0o100755 if key == 'scripts/codex-buildflow' else 0o100644) << 16
            z.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    if path.stat().st_size > 128_000_000:
        raise ValueError('Archive too large')
    return sha256(path.read_bytes()).hexdigest() + '  ' + path.name + '\n'


def main():
    source = {name: read(name) for name in read(MANIFEST).decode().splitlines()}
    lock = json.loads(source['package-lock.json'])
    version = json.loads(source['package.json'])['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+-rc\.\d+', version):
        raise ValueError('Expected a private candidate')
    if version != lock['version'] or version != lock['packages']['']['version'] or version != json.loads(source[PLUGIN+'.codex-plugin/plugin.json'])['version']:
        raise ValueError('Version mismatch')
    runtime = {k: source[k] if k in source else read(k) for k in installer.contents(ROOT)}
    for key, data in source.items():
        if key in ('scripts/bf.py', 'server/api.mjs', 'server/worker.mjs', 'server/projection.mjs',
                   'server/local.mjs', 'server/sqlite.mjs', 'server/standalone.mjs') or key.endswith('.sql') and key.startswith('drizzle/'):
            runtime[key] = data
    runtime['server/pages.mjs'] = subprocess.check_output(['node', '--input-type=module', '-e',
        "import {demo,live} from './server/pages.mjs'; for(const [k,v] of Object.entries({demo,live})) "
        "console.log('export const '+k+'='+JSON.stringify(v)+';')"], cwd=ROOT)
    plugin = {k: v for k, v in source.items() if k.startswith(PLUGIN)}
    plugin.update({PLUGIN + 'runtime/' + k: v for k, v in runtime.items()})
    plugin['.agents/plugins/marketplace.json'] = source['distribution/marketplace.json']
    plugin[PLUGIN + 'UI-LICENSES.txt'] = notices(lock)
    for key in ('LICENSE', 'THIRD_PARTY.md', 'SECURITY.md'):
        plugin[PLUGIN + key] = plugin[key] = source[key]
    plugin['scripts/bf.py'] = source['scripts/bf.py']
    plugin['README.md'] = source['README.md']
    plugin['README.en.md'] = source['README.en.md']
    plugin['README.zh-CN.md'] = source['README.zh-CN.md']
    plugin['docs/distribution.md'] = source['docs/distribution.md']
    page = source['distribution/index.html']
    for language in ('en', 'zh-CN'):
        for screen in ('dashboard', 'requests', 'detail'):
            label = screen + '-' + language
            key = 'docs/images/' + label + '.png'
            image = plugin[key] = source[key]
            if not image.startswith(b'\x89PNG\r\n\x1a\n'):
                raise ValueError('Invalid screenshot: ' + key)
            page = page.replace(('@@' + label + '@@').encode(), base64.b64encode(image))
    if b'@@' in page:
        raise ValueError('Unresolved offline asset')
    full = dict(plugin)
    for key in ('CHANGELOG.md', 'CONTRIBUTING.md'):
        full[key] = source[key]
    full['index.html'] = page
    out = ROOT / 'candidates' / version
    if out.resolve() != out:
        raise ValueError('Invalid output directory')
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        stage = Path(tmp)
        sums = ''.join(bundle(stage, 'BuildFlow-' + version + suffix, files)
                       for suffix, files in [('', full), ('-plugin', plugin), ('-source', source)])
        (stage / 'SHA256SUMS').write_text(sums)
        for item in sorted(stage.iterdir()):
            item.replace(out / item.name)
    print(sums, end='')


if __name__ == '__main__':
    main()
