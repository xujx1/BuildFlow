"""BuildFlow stage products. No directory crawl, global hook or unscoped upload."""
import argparse
import hashlib
import re
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from feishu_mcp import (ID, ROOT, authorized, blob, checked, load, locked,
                        paths, publish, read, save, versions, write)

STAGES = 'init requirements prototype design cases code verify release archive'.split()
DOCS = 'notes prd prototype design test code report release review'.split()
TITLES = '项目初始化 产品需求 交互原型 技术方案 测试设计 编码实现 集成验证 发布记录 交付回顾'.split()
CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
       "img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'")
LINKS = ('\n\n## 交互原型与预览\n\n[打开交互式原型（本机）](http://127.0.0.1:48761/) · '
         '[本地 HTML 文件](prototype.html) · [页面预览](preview.png)\n\n'
         '飞书文档末尾附有页面预览与离线原型。下载 BuildFlow.html，用浏览器打开。\n')


def product(root, run, stage, attempt):
    if (not re.fullmatch(ID, run) or type(stage) is not int or stage not in range(9)
            or type(attempt) is not int or not 1 <= attempt <= 999):
        raise ValueError('Invalid product scope')
    directory = root/'.local/buildflow'/run/f'{stage:02d}-{attempt:03d}'
    return checked(root, directory/(STAGES[stage]+'.md'))


def prepare_prototype(root, document, prototype=None, preview=None):
    root = Path(root).resolve(strict=True)
    md = checked(root, document)
    if not re.fullmatch(r'\.local/buildflow/'+ID+r'/01-\d{3}/requirements\.md', md.relative_to(root).as_posix()):
        raise ValueError('Expected a stage-one PRD')
    page = checked(root, md.with_name('prototype.html'))
    image = checked(root, md.with_name('preview.png'))
    stamp = checked(root, md.with_name('.prototype.json'))
    meta = load(stamp) if stamp.exists() else {}
    text = read(root, md).decode().removesuffix(LINKS)
    if prototype and checked(root, prototype) != page or preview and checked(root, preview) != image:
        raise ValueError('Prototype files must be siblings of the PRD')
    content = read(root, page)
    digest = hashlib.sha256(content).hexdigest()
    if not preview and (not image.exists() or meta.get('html') != digest):
        # Render without giving the document a file origin or network access.
        policy = f'<!doctype html><meta http-equiv="Content-Security-Policy" content="{CSP}">'
        screen = subprocess.run(['node', str(Path(__file__).with_name('capture.mjs'))],
                                input=policy.encode()+content, capture_output=True, timeout=40, check=True)
        if not screen.stdout.startswith(b'\x89PNG\r\n\x1a\n'):
            raise ValueError('Screenshot unavailable')
        write(image, screen.stdout)
    read(root, image)
    save(stamp, {'html':digest})
    write(md, (text+LINKS).encode())
    return page, image


def register(root, client, run, stage, attempt, document, prototype, preview):
    _, state, _ = paths(root)
    with locked(state):
        cfg = load(state/'approved.json')
        if not authorized(cfg, root, client.project, run):
            raise ValueError('Project not authorized')
        path = product(root, run, stage, attempt)
        if document and checked(root, document) != path:
            raise ValueError('Unexpected stage document')
        data = read(root, path)
        digest = hashlib.sha256(data).hexdigest()
        assets, snapshots = {}, {}
        if stage == 1:
            for supplied, name in ((prototype, 'prototype.html'), (preview, 'preview.png')):
                src = path.with_name(name)
                if supplied and checked(root, supplied) != src:
                    raise ValueError('Unexpected prototype')
                content = read(root, src)
                fp = hashlib.sha256(content).hexdigest()
                assets[str(src.relative_to(root))] = fp
                snapshots[blob(root, fp, src.suffix)] = content
        elif prototype or preview:
            raise ValueError('Only the PRD includes attachments')
        # A changed file may never bypass the execution engine's review seal.
        execution = path.parent.parent/'state.json'
        state_data = load(execution)
        step = next((s for s in state_data['steps'] if s['stage']==stage and s['attempt']==attempt), {})
        if (state_data['project'] != client.project or state_data['run'] != run or
                step.get('evaluation', {}).get('passed') is not True or
                step.get('seal') != [digest, *assets.values()]):
            raise ValueError('Unreviewed stage product')
        prefix = f'{client.project}.{run}.{DOCS[stage]}.{attempt}.v'
        known = versions(cfg['items'], prefix)
        latest = max(known, default=0)
        if latest:
            old = cfg['items'][known[latest]]
            if old.get('automatic') and old['original'] == digest and old.get('assets', {}) == assets:
                return known[latest], latest
        # First registration after closing requires the original completed, reviewed
        # version and an explicit project archive grant. Never reopen the session.
        late=False
        try:client.session(run)
        except ValueError:
            final=client.latest(run,stage,attempt)
            review=step.get('review_request')
            result=step.get('independent_review',{})
            if (latest or step.get('sync') not in ('disabled','failed') or step.get('state') not in ('done','completed')
                    or not final or final['payload']['state']!=step['state']
                    or state_data.get('review_required') and not review
                    or review and (not result.get('passed') or not result.get('review_id')
                                  or result['review_id']!=review.get('review_id'))):
                raise
            late=True
        version = latest + 1
        key = prefix + str(version)
        # A content marker survives Markdown conversion and prevents attaching media to unrelated docs.
        marker = 'BF' + digest[:24]
        marked = data + ('\n\n'+marker+'\n').encode()
        source = hashlib.sha256(marked).hexdigest()
        snapshots[blob(root, source, '.md')] = marked
        for dest, content in snapshots.items():
            dest.parent.mkdir(mode=0o700, exist_ok=True)
            if not dest.exists():
                write(dest, content)
        cfg['items'][key] = dict(file=path.name, sha256=source, original=digest, assets=assets, late=late,
            stage=stage, title=f'{client.project} · {TITLES[stage]} · {run[:8]} · {attempt}.{version}',
            markers=[marker], automatic=True, snapshot=True)
        save(state/'approved.json', cfg)
        return key, version


def archive_stage(client, run, stage, attempt=1, *, root, document=None, prototype=None, preview=None):
    """Only called from the skill after successful stage validation. Failures never close the task."""
    project, state, registry = paths(root)
    config = checked(project, state/'approved.json')
    if not config.exists() or not authorized(load(config), project, client.project, run):
        return {'status':'disabled'}
    if client.folder.resolve() != state or not re.fullmatch(ID, client.project):
        raise ValueError('Wrong workspace')
    client.session(run, flush=True)
    key, version = register(project, client, run, stage, attempt, document, prototype, preview)
    def report(status, url=None):
        client.record_artifact(run, stage, attempt, DOCS[stage], version, status, url)
        client.kick(run)
    report('pending')
    try:
        receipt = publish(key, root=project)
    except Exception:
        entry = load(registry).get(key, {}) if registry.exists() else {}
        status = 'pending' if entry.get('status') == 'pending' else 'failed'
        if status == 'failed':
            report(status)
        return dict(status=status, key=key, version=version)
    report('verified', receipt['url'])
    return dict(**receipt, key=key, version=version)


def preview_server(root, run, attempt=1, port=48761):
    project = Path(root).resolve(strict=True)
    md = product(project, run, 1, attempt)
    content = {'/': ('text/html; charset=utf-8', read(project, md.with_name('prototype.html'))),
               '/preview.png': ('image/png', read(project, md.with_name('preview.png')))}
    content['/prototype.html'] = content['/']
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}' or self.path not in content:
                self.send_error(404)
                return
            kind, data = content[self.path]
            self.send_response(200)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Security-Policy', CSP+"; frame-ancestors 'none'")
            self.send_header('Content-Type', kind)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
    return ThreadingHTTPServer(('127.0.0.1',port), Handler)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['prepare','preview'])
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--run', required=True)
    parser.add_argument('--attempt', type=int, default=1)
    args = parser.parse_args()
    if args.command == 'prepare':
        prepare_prototype(args.root, product(args.root.resolve(), args.run, 1, args.attempt))
    else:
        with preview_server(args.root, args.run, args.attempt) as server:
            print('http://127.0.0.1:48761/', flush=True)
            server.serve_forever()
