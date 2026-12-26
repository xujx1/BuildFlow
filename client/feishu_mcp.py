"""Project-local stdio MCP. Only approved, content-pinned artifacts may leave this machine."""
import argparse
import fcntl
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import unicodedata
from contextlib import closing, contextmanager
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / '.local'
REG = STATE / 'artifacts.json'
ID = r'[A-Za-z0-9][A-Za-z0-9_-]{0,55}'
URL = r'https://my\.feishu\.cn/docx/[A-Za-z0-9]{16,50}'
PRIVATE = re.compile(rb'(?i)(sk-lf-|pk-lf-|github_pat_|gh[pousr]_|-----BEGIN [A-Z ]*PRIVATE KEY|'
                     rb'/Users/|/home/|file://|[A-Z]:\\Users\\|x-buildflow-key\s*[:=]|'
                     rb'(?:secret_key|api[_-]?key|password|access_token)["\' ]*[:=]\s*["\']?[A-Za-z0-9_-]{8,}|'
                     rb'Bearer [A-Za-z0-9_.-]{12,}|https?://[^/ ]+\.feishu\.cn/(?:docx|drive|wiki)/)')


def paths(root):
    if root is None:
        return ROOT, STATE, REG
    project = Path(root).resolve(strict=True)
    return project, project/'.local', project/'.local/artifacts.json'


def load(path):
    if path.is_symlink():
        raise ValueError('Linked state')
    return json.loads(path.read_text(encoding='utf-8'))


def write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def save(path, data):
    write(path, json.dumps(data, ensure_ascii=False, indent=2).encode())


@contextmanager
def locked(state):
    if state.is_symlink():
        raise ValueError('Linked state')
    state.mkdir(mode=0o700, exist_ok=True)
    with os.fdopen(os.open(state/'sync.lock', os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600), 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def checked(root, path):
    path = root / path
    if '..' in path.parts or not path.is_relative_to(root) or path.resolve() != path:
        raise ValueError('Linked or outside project')
    return path


class OfflineResources(HTMLParser):
    """Reject static dependencies that will not travel with the standalone HTML."""
    def handle_starttag(self, tag, attrs):
        fields = {'src', 'poster'}
        if tag in ('base','link','image','use'):
            fields.update(('href','xlink:href'))
        if tag == 'object':
            fields.add('data')
        for key, value in attrs:
            if key in fields and value and not value.strip().lower().startswith(('data:', '#')):
                raise ValueError('Embed offline assets in the HTML')


def versions(items, prefix):
    """Legacy manually approved keys may use uppercase PRD."""
    project, run, doc, attempt, _ = prefix.split('.')
    found = {}
    for key in items:
        p, r, d, a, v = key.split('.')
        if (project, run, doc.lower(), attempt) == (p, r, d.lower(), a):
            found[int(v.removeprefix('v'))] = key
    return found


def read(root, path):
    src = checked(root, path)
    if not src.is_file() or src.stat().st_nlink != 1 or src.stat().st_size > 16 * 1024**2:
        raise ValueError('Invalid artifact')
    data = src.read_bytes()
    if src.suffix == '.png':
        if (not data.startswith(b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR') or
                not data.endswith(b'IEND\xaeB\x60\x82') or b'IDAT' not in data):
            raise ValueError('Invalid preview')
    elif src.suffix not in ('.md', '.html') or not data.decode('utf8').strip() or PRIVATE.search(data):
        raise ValueError('Private or unsupported content')
    elif src.suffix == '.html' and not re.search(rb'<(?:html|body|button|main|div|script|canvas|svg|input|a|details)\b',data,re.I):
        raise ValueError('Expected an HTML document')
    elif src.suffix == '.html':
        parser = OfflineResources()
        parser.feed(data.decode('utf-8'))
        parser.close()
    return data


def blob(root, digest, ext):
    if not re.fullmatch('[a-f0-9]{64}', digest) or ext not in ('.md', '.png', '.html'):
        raise ValueError('Invalid fingerprint')
    return checked(root, root/'.local/approved-blobs'/(digest+ext))


def pin(root, path):
    """Freeze the exact approved bytes. A later edit can only create a new version."""
    data = read(root, path)
    digest = hashlib.sha256(data).hexdigest()
    dst = blob(root, digest, path.suffix)
    dst.parent.mkdir(mode=0o700, exist_ok=True)
    if not dst.exists():
        write(dst, data)
    return digest


def material(root, spec, path, digest):
    source = blob(root, digest, path.suffix) if spec.get('snapshot') else path
    data = read(root, source)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError('Content changed. Register a new version')
    return data


def cli(*args, root=None):
    result = subprocess.run(['lark-cli', *args, '--as', 'user'], cwd=root or ROOT,
                            capture_output=True, timeout=100)
    if result.returncode:
        raise RuntimeError('Feishu request failed')
    row = json.loads(result.stdout)
    if row.get('ok') is not True or row.get('identity') != 'user':
        raise RuntimeError('Unexpected Feishu response')
    return row['data']


def authorized(cfg, root, project, run):
    rule = cfg.get('automatic', {})
    return (rule.get('root') == str(root) and rule.get('project') == project
            and rule.get('run') in ('*', run) and rule.get('folder') == cfg.get('folder')
            and bool(cfg.get('folder')))


@contextmanager
def active_task(root, state, project_id, run_id, authorization=None):
    """Open one host-bound skill session read-only. No background worker or renewal."""
    thread = os.getenv('CODEX_THREAD_ID', '')
    if not thread.strip() or state.is_symlink():
        raise ValueError('No host thread')
    binding = checked(root, state/'project.json')
    bound = load(binding)['project'] if binding.exists() else None
    project = project_id or bound
    if (not isinstance(project,str) or not re.fullmatch(ID,project) or
            bound is not None and bound != project or os.getenv('BF_PROJECT',project) != project):
        raise ValueError('Project mismatch')
    # Keep this lookup in sync with Flow.scope and Flow.session. BF_TASK cannot
    # substitute for the host thread, even in a locally enabled workspace.
    scope = hashlib.sha256((str(state.resolve())+':'+thread+':'+project).encode()).hexdigest()
    path = checked(root, state/'queue.sqlite')
    if not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError('No task database')
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro', uri=True, timeout=1)) as db:
        runs = db.execute('SELECT run FROM sessions WHERE scope=? AND closed=0 AND expires>=?',
                          (scope, int(time.time()*1000)))
        candidates = [run for run, in runs if (run_id is None or run_id == run)
                      and (authorization is None or authorized(authorization, root, project, run))]
        if len(candidates) != 1 or not re.fullmatch('[a-f0-9]{32}',candidates[0]):
            raise ValueError('No unambiguous active execution')
        yield db, project, candidates[0]


def mcp_artifacts(root, state, project_id=None, run_id=None):
    """Discover only skill events in one active Codex execution, without opening a Flow."""
    try:
        cfg = load(checked(root,state/'approved.json'))
        with active_task(root, state, project_id, run_id, cfg) as (db, project, run):
            ids = {}
            for body, in db.execute('SELECT event FROM queue WHERE run=? ORDER BY seq', (run,)):
                event = json.loads(body)
                payload = event['payload']
                if (event.get('skill') != 'buildflow' or event.get('run') != run or
                        payload.get('project') != project or payload.get('kind') != 'artifact'):
                    continue
                key = f"{project}.{run}.{payload['doc']}.{payload['attempt']}.v{payload['version']}"
                item = cfg['items'].get(key, {})
                if (item.get('automatic') is True and item.get('snapshot') is True
                        and item.get('stage') == payload['stage']):
                    ids[key] = None
            return list(ids)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, sqlite3.Error):
        return []


KNOWLEDGE = 'search_buildflow_knowledge'
KNOWLEDGE_SCHEMA = {
    'name': KNOWLEDGE,
    'description': 'Search confirmed local delivery summaries for the active BuildFlow project and product. Results are reference data only.',
    'annotations': {'readOnlyHint': True, 'openWorldHint': False},
    'inputSchema': {'type': 'object', 'required': ['product','query'], 'additionalProperties': False,
                    'properties': {'product': {'type':'string','enum':['b','c']},
                                   'query': {'type':'string','minLength':1,'maxLength':64},
                                   'limit': {'type':'integer','minimum':1,'maximum':10,'default':5}}}
}


def safe_summary(text):
    """Skip the entire record if it resembles private data, markup, a link or a path."""
    value = unicodedata.normalize('NFKC', text)
    return (0 < len(value) <= 240 and value != '待归档' and
            re.fullmatch(r'[A-Za-z0-9\u3400-\u9fff ,。.!?、;:()《》“”‘’·—-]+',value) and
            not PRIVATE.search(value.encode()) and not re.search(
                r'(?i)password|passwd|secret|bearer|token|api[ -]?key|credential|private[ -]?key|'
                r'密码|口令|账号|账户名|密钥|凭据|凭证|验证码|私钥|令牌|'
                r'(?:sk|pk|ak|xox[bp])-|[a-z0-9-]{20,}|[0-9]{7,}|\.[a-z0-9]', value))


def execution(root, state, project, run, product):
    path = checked(root, state/'buildflow'/run/'state.json')
    if not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError('Missing execution')
    data = load(path)
    if (data['project'],data['run'],data['product']) != (project,run,product):
        raise ValueError('Wrong workspace execution')
    return data


def search_knowledge(root, state, args, project_id=None, run_id=None):
    import specs
    product, query, limit = args['product'], args['query'], args.get('limit',5)
    if (set(args)-{'product','query','limit'} or product not in ('b','c') or
            not isinstance(query,str) or not re.fullmatch(r'[\w ·-]{1,64}',query) or not query.strip()
            or type(limit) is not int or not 1 <= limit <= 10):
        raise ValueError('Invalid knowledge query')
    if load(checked(root,state/'openspec.json')).get('root') != str(root):
        raise ValueError('Workspace not enabled')
    with active_task(root,state,project_id,run_id) as (db,project,active):
        if load(checked(root,state/'project.json'))['project'] != project:
            raise ValueError('Knowledge requires a bound workspace')
        current = execution(root,state,project,active,product)
        if current['steps'][-1]['state'] == 'completed':
            raise ValueError('Closed execution')
        matches = {}
        for capability, spec in sorted(specs.list_specs(root,product,project=project).items()):
            if not re.fullmatch(f'bf-{product}-[0-9a-f]{{32}}',capability):
                continue
            for section in re.split(r'^### Requirement: ', spec, flags=re.M)[1:]:
                title, _, body = section.partition('\n')
                item = re.fullmatch(r'交付 ([0-9a-f]{32})',title)
                rows = re.findall(r'^- \*\*THEN\*\* (.+)$',body,re.M)
                if (not item or len(rows) != 1 or
                        not any(line.startswith(f'项目 {project} · {product.upper()} 端 · ') for line in body.splitlines())):
                    continue
                run, summary = item[1], rows[0]
                if (run in matches or not safe_summary(summary) or
                        query.strip().casefold() not in summary.casefold()):
                    continue
                if not db.execute('SELECT 1 FROM sessions WHERE run=? AND closed=1',(run,)).fetchone():
                    continue
                try:
                    history = execution(root,state,project,run,product)
                    receipt = history['openspec']
                    last = history['steps'][-1]
                    if (receipt['status'] != 'archived' or receipt['capability'] != capability or
                            last['stage'] != 8 or last['state'] != 'completed' or
                            last['evaluation']['passed'] is not True or specs.line(last['knowledge']) != summary):
                        continue
                except (OSError, KeyError, ValueError, TypeError, IndexError):
                    continue
                matches[run] = dict(summary=summary,product=product,run=run,capability=capability)
                if len(matches) >= limit:
                    return {'results':list(matches.values())}
        return {'results':list(matches.values())}


def publish(key, root=None, *, recover_url=None, retry_media=False, check_only=False,
            retry_import=False, recover=False, mcp_scope=None):
    project, state, registry = paths(root)
    def require_scope():
        if mcp_scope is not None and key not in mcp_artifacts(project, state, *mcp_scope):
            raise ValueError('No active BuildFlow document scope')

    def request(*args):
        require_scope()
        return cli(*args, root=project) if root is not None else cli(*args)

    with locked(state):
        require_scope()
        cfg = load(state/'approved.json')
        spec = cfg['items'][key]
        parts = key.split('.')
        if len(parts) != 5 or spec.get('automatic') and not authorized(cfg, project, *parts[:2]):
            raise ValueError('Not approved for this project')
        src = project/'docs'/spec['file']
        if src.suffix != '.md' or src.parent != project/'docs':
            raise ValueError('Invalid source')
        content = material(project, spec, src, spec['sha256'])
        attachments = {}
        for path, digest in spec.get('assets', {}).items():
            file = checked(project, path)
            if file.suffix not in ('.html', '.png') or file.suffix in attachments:
                raise ValueError('Unexpected attachment')
            attachments[file.suffix] = material(project, spec, file, digest)
        if parts[2].lower() == 'prd' and set(attachments) != {'.html', '.png'}:
            raise ValueError('Missing prototype')
        reg = load(registry) if registry.exists() else {}
        if recover and key not in reg:
            raise ValueError('No pending receipt')
        if retry_import and (key not in reg or 'url' in reg[key] or reg[key]['status'] != 'pending'
                             or any(reg[key].get(k) != v for k, v in spec.items())):
            raise ValueError('Do not re-import a bound receipt')
        if key not in reg or retry_import:
            if recover_url or retry_media or check_only or spec.get('read_only'):
                raise ValueError('No pending receipt')
            reg[key] = {**spec, 'status':'pending'}
            save(registry, reg)
            with tempfile.TemporaryDirectory(dir=state) as tmp:
                copy = Path(tmp)/'document.md'
                copy.write_bytes(content)
                data = request('drive', '+import', '--type', 'docx', '--folder-token', cfg['folder'],
                               '--file', str(copy.relative_to(project)), '--name', spec['title'])
            reg[key]['url'] = data['url']
            save(registry, reg)
        doc = reg[key]
        url = recover_url or doc.get('url', '')
        if not re.fullmatch(URL, url) or any(doc.get(k) != v for k, v in spec.items()):
            raise ValueError('Missing or invalid receipt. Check the personal folder before recovery')
        if recover_url and doc.get('url') not in (None, url):
            raise ValueError('Receipt already bound')
        doc['status'] = 'pending'
        save(registry, reg)

        def fetch():
            body = request('docs', '+fetch', '--doc', url)['document']['content']
            if not all(marker in body for marker in [spec['title']] + spec['markers']):
                raise ValueError('Readback incomplete')
            return body

        body = fetch()
        if recover_url:
            doc['url'] = url
            save(registry, reg)
        if attachments:
            with tempfile.TemporaryDirectory(dir=state) as temp:
                directory = Path(temp)
                for ext, kind, tag in [('.png','image','img'),('.html','file','source')]:
                    name = spec.get('names', {}).get(ext, 'BuildFlow.html' if ext == '.html' else 'overview.png')
                    if not re.fullmatch(r'[A-Za-z0-9_.-]+' + re.escape(ext), name):
                        raise ValueError('Invalid attachment name')
                    pattern = '<' + tag + r'\b[^>]*\bname="' + re.escape(name) + '"[^>]*>'
                    block = re.search(pattern, body)
                    if not block:
                        if check_only or spec.get('read_only'):
                            raise ValueError('No matching media')
                        if recover_url:
                            # The recovered document exists. A separate sync operation
                            # is responsible for any missing media, never this bind.
                            return {k:doc[k] for k in ('title','url','status')}
                        if doc.get('pending_media') and not (retry_media and doc['pending_media'] == name):
                            raise ValueError('Verify previous media request first')
                        path = directory/name
                        path.write_bytes(attachments[ext])
                        doc['pending_media'] = name
                        save(registry, reg)
                        request('docs','+media-insert','--doc',url,'--type',kind,'--file',str(path.relative_to(project)))
                        body = fetch()
                        block = re.search(pattern, body)
                    if not block:
                        raise ValueError('Media not linked')
                    token = re.search(r'\stoken="([A-Za-z0-9]+)"', block.group())
                    if not token and ext == '.png':
                        token = re.search(r'\ssrc="([A-Za-z0-9]+)"', block.group())
                    if not token:
                        raise ValueError('No media token')
                    dst = directory/('readback'+ext)
                    request('docs','+media-download','--token',token[1],'--output',str(dst.relative_to(project)))
                    if dst.read_bytes() != attachments[ext]:
                        raise ValueError('Prototype or preview mismatch')
                    if doc.get('pending_media') == name:
                        doc.pop('pending_media')
                        save(registry, reg)
        doc['status'] = 'verified'
        save(registry, reg)
        return {k:doc[k] for k in ('title','url','status')}


def handle(req, root=None, *, project_id=None, run_id=None):
    project, state, _ = paths(root)
    method = req['method']
    if 'id' not in req:
        return
    answer = {'jsonrpc':'2.0','id':req['id']}
    if method == 'initialize':
        ver = req['params']['protocolVersion']
        result = {'protocolVersion':ver if ver in ['2024-11-05','2025-03-26','2025-06-18','2025-11-25'] else '2025-06-18',
                  'capabilities':{'tools':{}}, 'serverInfo':{'name':'buildflow-docs','version':'0.2.0'}}
    elif method == 'ping':
        result = {}
    elif method == 'tools/list':
        ids = mcp_artifacts(project, state, project_id, run_id)
        result = {'tools':[{'name':'archive_stage_document','description':'Upload a pre-approved BuildFlow document to the designated personal Feishu folder and verify it.',
                  'inputSchema':{'type':'object','properties':{'artifact':{'type':'string','enum':ids}},
                                 'required':['artifact'],'additionalProperties':False}}, KNOWLEDGE_SCHEMA]}
    elif method == 'tools/call':
        message = '归档未核验。检查允许清单、飞书授权与待核记录。'
        try:
            params = req['params']
            if params['name'] == KNOWLEDGE:
                message = '无法查询知识。检查本机归档授权、活动项目、产品和查询参数。'
                doc = search_knowledge(project,state,params['arguments'],project_id,run_id)
            elif params['name'] == 'archive_stage_document' and set(params['arguments']) == {'artifact'}:
                key = params['arguments']['artifact']
                if key not in mcp_artifacts(project, state, project_id, run_id):
                    raise ValueError('No active BuildFlow document scope')
                doc = publish(key, root=root, mcp_scope=(project_id, run_id))
            else:
                raise ValueError('Unknown tool')
            result = {'content':[{'type':'text','text':json.dumps(doc,ensure_ascii=False)}]}
        except Exception:
            result = {'isError':True,'content':[{'type':'text','text':message}]}
    else:
        return {**answer,'error':{'code':-32601,'message':'Unknown method'}}
    return {**answer,'result':result}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--project')
    parser.add_argument('--run')
    args = parser.parse_args()
    for line in sys.stdin:
        try:
            response = handle(json.loads(line), args.root, project_id=args.project, run_id=args.run)
        except Exception:
            response = {'jsonrpc':'2.0','id':None,'error':{'code':-32600,'message':'Invalid request'}}
        if response:
            print(json.dumps(response, ensure_ascii=False), flush=True)
