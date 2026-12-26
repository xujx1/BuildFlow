"""Offline, user-owned BuildFlow release feed and project-local installer (POSIX)."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import tempfile
import uuid

SOURCE = Path(__file__).resolve().parents[1]
CLIENT = (
    'approve.py', 'assessment.py', 'artifact_quality.py', 'artifacts.py', 'capture.mjs', 'engine.py',
    'evaluator.ts', 'feishu_mcp.py', 'flow.py', 'installer.py', 'langfuse.py',
    'operations.py', 'knowledge.py', 'quality.ts', 'rubrics.py', 'review.py', 'specs.py', 'resources.py', 'vault.py', 'worker.py',
)
SKILLS = ('buildflow',) + tuple('buildflow-' + key for key in (
    'init', 'requirements', 'prototype', 'design', 'cases', 'code', 'verify', 'release', 'archive'))
FILES = (['client/' + p for p in CLIENT] + ['.agents/skills/' + s + '/SKILL.md' for s in SKILLS]
         + ['.agents/skills/buildflow/resources/stages.json'])
NODE = 'node_modules/playwright-core'
# SHA-256 over the sorted relative file names + content digests of playwright-core 1.65.2.
# Includes LICENSE, NOTICE and ThirdPartyNotices.txt. Review before upgrading.
PLAYWRIGHT = 'ea434200bad98d0565ce800e8abb56f4fe598de594d3ecc732967e0c5610fe0a'
PART = r'(?:0|[1-9][0-9]{0,7})'
VERSION = rf'{PART}\.{PART}\.{PART}'
RELEASE = re.compile(rf'v({VERSION})-([0-9a-f]{{64}})')
RUN = b'#!/bin/sh\nset -eu\nexec python3 -IB "$(dirname "$0")/bootstrap.py" "$@"\n'


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def trusted(path, directory=True):
    info = path.lstat()
    kind = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    require(kind and info.st_uid == os.getuid() and not info.st_mode & 0o022,
            'Expected an owner-controlled path without symlinks or shared write permissions')
    return path


def location(path):
    path = Path(path).expanduser()
    trusted(path)
    return path.resolve(strict=True)


def feed_path(path):
    path = location(path)
    for parent in path.parents:
        info = parent.stat()
        require(info.st_uid in (0, os.getuid()) and
                (not info.st_mode & 0o022 or info.st_mode & stat.S_ISVTX), 'Untrusted feed parent')
    return path


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def walk(root, path):
    for item in trusted(path).iterdir():
        if item.is_dir():
            yield from walk(root, item)
        else:
            yield trusted(item, False).relative_to(root).as_posix()


def contents(root):
    names = set(FILES)
    trusted(root / 'node_modules')
    dependencies = {key: sha((root/key).read_bytes()) for key in walk(root, root/NODE)}
    require(sha(encode(dependencies)) == PLAYWRIGHT, 'Unexpected playwright-core package')
    records = dict(dependencies)
    for key in names:
        path = root / key
        require(path.resolve() == path, 'Unexpected package symlink')
        records[key] = sha(trusted(path, False).read_bytes())
    return records


def verify(directory, name):
    match = RELEASE.fullmatch(name)
    require(match, 'Invalid release identity')
    expected = set(walk(directory, directory))
    records = contents(directory)
    manifest = encode({'version': match[1], 'files': records})
    require(expected == set(records) | {'manifest.json'} and sha(manifest) == match[2]
            and (directory/'manifest.json').read_bytes() == manifest, 'Release integrity check failed')
    return match[1]


def remove_stage(path):
    for folder, _, _ in os.walk(path):
        Path(folder).chmod(0o700)
    shutil.rmtree(path)


def publish(src, dest, version, identity=None):
    records = contents(src)
    body = encode({'version': version, 'files': records})
    name = f'v{version}-{sha(body)}'
    require(identity is None or identity == name, 'Unexpected release change')
    target = dest / name
    if target.exists():
        verify(target, name)
        return name
    tmp = Path(tempfile.mkdtemp(prefix='.stage-', dir=dest))
    try:
        for key in records:
            out = tmp / key
            out.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            shutil.copyfile(src/key, out)
        (tmp/'manifest.json').write_bytes(body)
        verify(tmp, name)
        for folder, _, files in os.walk(tmp, topdown=False):
            for file in files:
                (Path(folder)/file).chmod(0o400)
            Path(folder).chmod(0o500)
        tmp.rename(target)
    finally:
        if tmp.exists():
            remove_stage(tmp)
    return name


def candidates(feed):
    versions = {}
    for path in feed.iterdir():
        match = RELEASE.fullmatch(path.name)
        if match:
            require(match[1] not in versions, 'Duplicate release version')
            versions[match[1]] = path.name
    return versions


def order(version):
    return tuple(map(int, version.split('.')))


def pack(feed, version):
    require(re.fullmatch(VERSION, version), 'Expected a numeric major.minor.patch version')
    feed.mkdir(parents=True, exist_ok=True, mode=0o700)
    feed = feed_path(feed)
    fd = os.open(feed, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        require(version not in candidates(feed), 'Version already exists')
        publish(SOURCE, feed, version)
    finally:
        os.close(fd)
    return {'version': version}


def fetch(base, feed, current=None):
    feed = feed_path(feed)
    require(not feed.is_relative_to(base.parent), 'Keep the trusted feed outside the target workspace')
    versions = candidates(feed)
    require(versions, 'No local release')
    version = max(versions, key=order)
    if current and order(version) <= order(current):
        return None
    name = versions[version]
    verify(feed/name, name)
    return publish(feed/name, trusted(base/'releases'), version, name)


def link_name(base, key):
    path = base/key
    target = os.readlink(path)
    require(target.startswith('releases/') and RELEASE.fullmatch(target[9:]), 'Invalid release pointer')
    return target[9:]


def switch(base, key, name):
    path = base/key
    if path.is_symlink() or path.exists():
        link_name(base, key)
    tmp = base/('.switch-' + uuid.uuid4().hex)
    tmp.symlink_to('releases/' + name)
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def skills(root, install=False):
    folder = root / '.agents' / 'skills'
    for path in (folder.parent, folder):
        if install:
            path.mkdir(mode=0o700, exist_ok=True)
        trusted(path)
    for name in SKILLS:
        path = folder/name
        target = '../../.buildflow/current/.agents/skills/' + name
        if install:
            require(not path.is_symlink() and not path.exists(), 'Existing project skill would conflict')
        else:
            require(path.is_symlink() and os.readlink(path) == target, 'Project skill link changed')
        yield path, target


def inventory(root):
    """Only fixed project conventions, never code, private filenames or file contents."""
    groups = {
        '技术栈': [('package.json', 'Node.js'), ('pyproject.toml', 'Python'),
                  ('requirements.txt', 'Python'), ('go.mod', 'Go'), ('Cargo.toml', 'Rust'),
                  ('pom.xml', 'Java'), ('build.gradle', 'Gradle'), ('tsconfig.json', 'TypeScript')],
        '应用结构': [('src', '应用源码'), ('client', '客户端'), ('server', '服务端'),
                  ('web', '网页'), ('app', '应用入口'), ('api', '接口'), ('public', '静态资源'),
                  ('drizzle', '数据库迁移'), ('migrations', '数据库迁移')],
        '维护与验证': [('README.md', '项目说明'), ('docs', '文档'), ('openspec', '需求规范'),
                    ('test', '测试'), ('tests', '测试'), ('e2e', '端到端测试')]
    }
    lines = []
    for label, entries in groups.items():
        found = dict.fromkeys(name for key, name in entries
                              if not (root/key).is_symlink() and (root/key).exists())
        if found:
            lines.append(label + '包含' + '、'.join(found) + '。')
    return lines or ['项目尚未识别到常见应用入口，首个需求归档后补充已验证的功能。']


def install(root, feed):
    root, feed = location(root), feed_path(feed)
    base = root/'.buildflow'
    require(not base.is_symlink() and not base.exists(), 'Existing installation or project files')
    require(not (root/'.local').is_symlink(), 'Unsafe workspace state directory')
    planned = list(skills(root, install=True))
    created = []
    base.mkdir(mode=0o700)
    try:
        (base/'releases').mkdir(mode=0o700)
        name = fetch(base, feed)
        switch(base, 'current', name)
        (base/'application.md').write_text(
            '# 应用知识库 · v1\n\n' + '\n\n'.join(inventory(root)) +
            '\n\n首次运行后，请按产品端查阅工作区内的应用知识库。\n', encoding='utf-8')
        (base/'feed.json').write_bytes(encode(str(feed)))
        (base/'bootstrap.py').write_bytes(Path(__file__).read_bytes())
        (base/'run').write_bytes(RUN)
        (base/'run').chmod(0o500)
        for path, target in planned:
            path.symlink_to(target)
            created.append(path)
    except BaseException:
        for path in created:
            path.unlink(missing_ok=True)
        remove_stage(base)
        raise
    return {'version': RELEASE.fullmatch(name)[1], 'automatic': True}


def manage(root, action):
    root = location(root)
    base = trusted(root/'.buildflow')
    releases = trusted(base/'releases')
    require(not (root/'.local').is_symlink(), 'Unsafe workspace state directory')
    list(skills(root))
    with trusted(base/'bootstrap.py', False).open('rb') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        name = link_name(base, 'current')
        held = base/'hold'
        if held.is_symlink() or held.exists():
            require(trusted(held, False).read_bytes() == b'rollback', 'Unexpected hold file')
        if action == 'rollback':
            previous = link_name(base, 'previous')
            verify(releases/previous, previous)
            if not held.exists():
                with held.open('xb') as stream:
                    stream.write(b'rollback')
            switch(base, 'current', previous)
            name = previous
        version = verify(releases/name, name)
        if action == 'update' or (action == 'run' and not held.exists()):
            try:
                source = json.loads(trusted(base/'feed.json', False).read_bytes())
                require(isinstance(source, str) and Path(source).is_absolute(), 'Invalid feed configuration')
                candidate = fetch(base, Path(source), version)
            except (OSError, ValueError) as error:
                if action != 'run':
                    raise
                print('BuildFlow update unavailable. Using verified local release.', file=sys.stderr)
                candidate = None
            if candidate:
                switch(base, 'previous', name)
                switch(base, 'current', candidate)
                name = candidate
                version = RELEASE.fullmatch(name)[1]
            if action == 'update':
                held.unlink(missing_ok=True)
        return releases/name, {'version': version, 'automatic': not held.exists()}


def main():
    os.umask(0o077)
    if Path(__file__).name == 'bootstrap.py':
        root = SOURCE
        release, _ = manage(root, 'run')
        args = sys.argv[1:]
        # Restrict the launcher's own root while leaving test arguments after -- intact.
        prefix = args[:args.index('--')] if '--' in args else args
        require(not any(a.split('=')[0] in ('--r', '--ro', '--roo', '--root') for a in prefix),
                'Workspace root is fixed')
        os.chdir(root)
        os.environ['BUILDFLOW_PLAYWRIGHT_ROOT'] = str(release)
        os.execv(sys.executable, [sys.executable, '-EsB', str(release/'client/engine.py'),
                                  '--root', str(root), *args])
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    for command in ('pack', 'install', 'status', 'update', 'rollback'):
        cmd = sub.add_parser(command)
        if command in ('pack', 'install'):
            cmd.add_argument('--feed', required=True, type=Path)
        if command == 'pack':
            cmd.add_argument('--version', required=True)
        else:
            cmd.add_argument('--root', required=True, type=Path)
    args = parser.parse_args()
    if args.action == 'pack':
        info = pack(args.feed, args.version)
    elif args.action == 'install':
        info = install(args.root, args.feed)
    else:
        _, info = manage(args.root, args.action)
    print(json.dumps(info))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        print(error if isinstance(error, ValueError) else type(error).__name__, file=sys.stderr)
        sys.exit(2)
