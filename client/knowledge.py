"""Opt-in, project-scoped knowledge records for completed BuildFlow executions.

Only enqueue a separately authored, screened reflection and the verified review
link. Never send specification contents, user requests, transcripts or source.
"""
import argparse
import json
from pathlib import Path
import re
import sqlite3
import unicodedata

from feishu_mcp import ID, URL, authorized, checked, save


class Refused(ValueError):
    """Only fixed diagnostic codes from this module may cross the CLI boundary."""


def require(ok, code):
    if not ok:
        raise Refused(code)


def text(root, path):
    source = checked(root, path)
    require(source.is_file() and source.stat().st_nlink == 1 and source.stat().st_size <= 16 * 1024**2,
            'unsafe_file')
    return source.read_text(encoding='utf-8')


def config(root, name):
    path = checked(root, root / '.local' / name)
    if not path.exists():
        return None
    value = json.loads(text(root, path))
    require(type(value) is dict, 'invalid_configuration')
    return value


def configure(root, project, action='status'):
    root = Path(root).resolve(strict=True)
    require(root.is_dir() and re.fullmatch(ID, project), 'invalid_scope')
    bound = config(root, 'project.json')
    require(bound is None or bound.get('project') == project, 'project_mismatch')
    current = config(root, 'knowledge.json')
    expected = dict(root=str(root), project=project, enabled=True)
    require(current is None or (current == expected and current.get('enabled') is True),
            'authorization_mismatch')
    path = checked(root, root / '.local/knowledge.json')
    if action == 'enable':
        path.parent.mkdir(mode=0o700, exist_ok=True)
        save(path, expected)
        return 'enabled'
    if action == 'disable':
        path.unlink(missing_ok=True)
        return 'disabled'
    require(action == 'status', 'invalid_action')
    return 'enabled' if current else 'disabled'


# Favor a small, legible prose alphabet over trying to redact arbitrary material.
PROSE = re.compile(r"""[A-Za-z0-9\u3400-\u4dbf\u4e00-\u9fff ,.!?;:'"()，。！？、；：（）“”‘’—·…-]+""")
PRIVATE = re.compile(
    r'https?|www|ftp|localhost|mailto|file:|\.[a-z0-9]|[a-z0-9]。[a-z0-9]|\.\.|'
    r'(?:\d[ -]?){6}|[a-z0-9]{24}|[a-z0-9-]{32}|[a-f0-9]{16}|'
    r'api[ -]?key|private[ -]?key|access[ -]?key|secret|password|passwd|credential|token|'
    r'cookie|bearer|authorization|session[ -]?id|sk-|pk-|'
    r'密钥|秘钥|凭据|密码|口令|令牌|账号|帐号|手机号|身份证|提示词|原始对话|'
    r'(?:system|user|assistant|developer)\s*:|prompt|ignore previous|'
    r'用户说|用户要求|用户输入|用户指令|任务原文|'
    r'(?:^|[ ,。!?:“‘])(?:请|帮我|我要|我需要|我希望|你能|给我|'
    r'please\b|i (?:want|need)\b|can you\b)|'
    r'[a-z0-9]\s*\(|\(\s*\)|(?:^| )--?[a-z]|'
    r'git (?:push|pull|add|commit|clone|reset)|docker run|create table|'
    r'(?<![a-z])(?:def|class|function|const|let|var|import|export|return|eval|sudo|curl|wget|'
    r'python3?|npm|bash|chmod|select|insert|delete|drop|alter|exec)(?![a-z])', re.I)


def safe_summary(summary, data):
    if (not isinstance(summary, str) or not 10 <= len(summary) <= 480
            or summary != ' '.join(summary.split()) or not PROSE.fullmatch(summary)):
        return False
    normalized = unicodedata.normalize('NFKC', summary).casefold()
    if PRIVATE.search(normalized) or len(set(re.findall(r'[a-z\u3400-\u9fff]', normalized))) < 4:
        return False
    if any(re.search('[a-z]', part) and re.search('[0-9]', part)
           for part in re.findall('[a-z0-9]{16,}', normalized)):
        return False
    # A summary must be independently written. Do not echo the task or clarification transcript.
    private = [data.get('goal')]
    private.extend(s.get(k) for s in data.get('steps', []) for k in ('decision','requested_change'))
    for item in data.get('questions', []):
        private.extend([item.get('question'), item.get('answer')])
    return not any(unicodedata.normalize('NFKC', source).casefold() in normalized
                   for source in private if isinstance(source, str) and len(source.strip()) >= 8)


def check_spec(root, client, run, data, summary):
    receipt = data['openspec']
    require(re.fullmatch('bf-[a-f0-9]{32}', client.session_id), 'session_mismatch')
    cap = 'bf-' + data['product'] + '-' + client.session_id[3:]
    require(receipt.get('capability') == cap and receipt.get('change') == 'track-' + cap + '-' + run,
            'spec_scope_mismatch')
    # Read only this session's merged specification. A phrase in another run or in
    # a goal, proposal, task list or different section is not evidence of archival.
    body = text(root, root / 'openspec/specs' / cap / 'spec.md')
    sections = re.split(r'(?m)^### Requirement: ', body)[1:]
    matches = [s.splitlines() for s in sections if s.startswith('交付 ' + run + '\n')]
    require(len(matches) == 1, 'spec_requirement_mismatch')
    lines = matches[0]
    prefix = f"项目 {client.project} · {data['product'].upper()} 端 · "
    require(lines.count('#### Scenario: 验收与复用') == 1, 'spec_scenario_mismatch')
    scenario = lines.index('#### Scenario: 验收与复用')
    projects = [line for line in lines[:scenario] if line.startswith('项目 ')]
    results = [line for line in lines if line.startswith('- **THEN**')]
    require(len(projects) == 1 and projects[0].startswith(prefix)
            and results == ['- **THEN** ' + summary] and results[0] in lines[scenario + 1:]
            and not any(line.startswith('#') for line in lines[scenario + 1:lines.index(results[0])]), 'spec_summary_mismatch')


def review_link(root, project, run, stage):
    approved = config(root, 'approved.json')
    require(approved and authorized(approved, root, project, run), 'review_not_authorized')
    key = f"{project}.{run}.review.{stage['attempt']}.v1"
    item = approved.get('items', {}).get(key)
    receipt = (config(root, 'artifacts.json') or {}).get(key)
    if not item or not receipt or receipt.get('status') != 'verified':
        return None
    require(item.get('automatic') is True and item.get('snapshot') is True and item.get('stage') == 8
            and item.get('file') == 'archive.md' and re.fullmatch('[a-f0-9]{64}', item.get('original', ''))
            and stage.get('seal') == [item['original']]
            and all(receipt.get(k) == v for k, v in item.items()), 'review_mismatch')
    url = receipt.get('url')
    require(isinstance(url, str) and re.fullmatch(URL, url), 'untrusted_link')
    return url


def publish(client, run, data):
    """Record once through the existing scoped Flow outbox. This module never connects to a service."""
    try:
        root = Path(client.folder).parent.resolve(strict=True)
        require(client.folder.resolve(strict=True) == root / '.local', 'workspace_mismatch')
        if configure(root, client.project) == 'disabled':
            return dict(status='disabled')
        require((config(root, 'project.json') or {}).get('project') == client.project
                and data.get('project') == client.project and data.get('run') == run
                and re.fullmatch('[0-9a-f]{32}', run) and data.get('product') in ('b', 'c'), 'scope_mismatch')
        client.session(run, flush=True)
        steps = data.get('steps', [])
        if not steps or steps[-1].get('stage') != 8 or steps[-1].get('state') != 'completed':
            return dict(status='pending', reason='completion')
        stage = steps[-1]
        require(stage.get('evaluation', {}).get('passed') is True
                and type(stage.get('attempt')) is int and 1 <= stage['attempt'] <= 999, 'unapproved_archive')
        summary = stage.get('knowledge')
        require(safe_summary(summary, data), 'unsafe_summary')
        if data.get('openspec', {}).get('status') != 'archived':
            return dict(status='pending', reason='openspec')
        check_spec(root, client, run, data, summary)
        if stage.get('sync') != 'verified':
            return dict(status='pending', reason='review')
        url = review_link(root, client.project, run, stage)
        if not url:
            return dict(status='pending', reason='review')
        client.record_knowledge(run, stage['attempt'], data['product'], summary, url)
        return dict(status='recorded')
    except Refused as error:
        return dict(status='refused', reason=str(error))
    except (AttributeError, KeyError, TypeError, ValueError, OSError, RuntimeError, sqlite3.Error):
        return dict(status='refused', reason='invalid_evidence')


def merge_fact(book, run, summary, root):
    """A named fact replaces its topic, and replaying an old run never rolls it back."""
    if not summary or run in book['runs']:
        return
    match = re.match(r'^([\u3400-\u9fffA-Za-z0-9 ]{2,20})[：:](.+)$', summary)
    key = match[1].strip() if match else summary
    from installer import inventory
    current = inventory(root)
    if book['facts'].get(key) != summary or book['inventory'] != current:
        book['inventory'] = current
        book['facts'].pop(key, None)
        book['facts'][key] = summary
        book['version'] += 1
    book['runs'].append(run)


def handbook_text(book, name):
    parts = ['# ' + name + ' · v' + str(book['version']), '## 项目概况', *book['inventory']]
    groups = {}
    for fact in book['facts'].values():
        section = next((label for pattern, label in [
            ('接口|存储|数据库|架构|依赖', '架构与数据'),
            ('测试|验证|验收|复测', '验证方法'),
            ('发布|部署|运维|回退', '发布与维护')
        ] if re.search(pattern, fact)), '功能与业务规则')
        groups.setdefault(section, []).append(fact)
    for section, facts in groups.items():
        parts.extend(['## ' + section, *facts])
    return '\n\n'.join(parts) + '\n'


def sync_handbook(client, root, location, state, folder):
    """Persist a stable receipt across readback failures and event retries."""
    import tempfile
    import time
    from feishu_mcp import cli
    cloud = state['shared']
    product = state['product']
    name = client.project + ' · ' + product.upper() + ' 端应用知识库'
    while state.get('sent', 0) < cloud['version']:
        if 'pending' not in state:
            version = cloud['version']
            title = name + ' · v' + str(version)
            body = handbook_text(cloud, name)
            markers = [title, *cloud['inventory'], *cloud['facts'].values()]
            state['pending'] = dict(version=version, markers=markers,
                                    occurred=int(time.time()*1000))
            save(location, state)
            with tempfile.TemporaryDirectory(dir=client.folder) as temp:
                file = Path(temp)/'handbook.md'
                file.write_text(body, encoding='utf-8')
                result = cli('drive', '+import', '--type', 'docx', '--folder-token', folder,
                             '--file', str(file.relative_to(root)), '--name', title, root=root)
            require(re.fullmatch(URL, result['url']), 'untrusted_link')
            state['pending']['url'] = result['url']
            save(location, state)
        pending = state['pending']
        require('url' in pending, 'check_import_receipt')
        url = pending['url']
        require(re.fullmatch(URL, url), 'untrusted_link')
        if 'event' not in pending:
            content = cli('docs', '+fetch', '--doc', url, root=root)['document']['content']
            require(all(m in content for m in pending['markers']), 'readback_incomplete')
            lines = pending['markers'][1:]
            summary = ('应用概况与维护说明。' + ' '.join(reversed(lines)))[:480].strip()
            pending['event'] = dict(skill='buildflow', run='@baseline-'+product,
                                    seq=pending['version'], occurred=pending['occurred'],
                                    payload=dict(kind='baseline', project=client.project,
                                                 product=product, summary=summary, url=url))
            save(location, state)
        client.sender(pending['event'])
        state['sent'] = pending['version']
        state['url'] = url
        del state['pending']
        save(location, state)


def handbook(client, data):
    """Maintain an offline edition and a separate edition for verified, opted-in facts."""
    import subprocess
    from installer import inventory
    from feishu_mcp import locked, write
    root = client.folder.parent.resolve(strict=True)
    project, product, run = data['project'], data['product'], data['run']
    require(project == client.project and product in ('b', 'c')
            and (config(root, 'project.json') or {}).get('project') == project, 'handbook_scope')
    client.session(run, flush=True)
    scope = dict(root=str(root), project=project, product=product)
    filename = 'handbook-' + product
    location = checked(root, client.folder / (filename+'.json'))
    last = data['steps'][-1] if data['steps'] else {}
    fact = None
    if last.get('stage') == 8 and last.get('state') == 'completed' and last.get('evaluation', {}).get('passed') is True:
        if safe_summary(last.get('knowledge'), data):
            fact = last['knowledge']
    with locked(checked(root, client.folder/'handbook-lock')):
        state = config(root, filename+'.json')
        if state is None:
            def edition():
                return dict(version=1, inventory=inventory(root), facts={}, runs=[])
            state = dict(scope, local=edition(), shared=edition())
        require(all(state.get(k)==v for k,v in scope.items()), 'handbook_scope')
        local = state['local']
        merge_fact(local, run, fact, root)
        save(location, state)
        body = handbook_text(local, project + ' · ' + product.upper() + ' 端应用知识库')
        write(checked(root, client.folder/(filename+'.md')), body.encode('utf-8'))
        result = dict(status='local', version=local['version'])
        if configure(root, project) != 'enabled':
            return result
        cfg = config(root, 'approved.json') or {}
        if not authorized(cfg, root, project, '*'):
            return dict(result, reason='project_authorization')
        folder = cfg['folder']
        require(state.setdefault('folder', folder) == folder, 'folder_mismatch')
        if fact and data.get('knowledge_index', {}).get('status') == 'recorded':
            recorded = client.db.execute("""SELECT 1 FROM queue WHERE run=?
                AND json_extract(event,'$.payload.kind')='knowledge'
                AND json_extract(event,'$.payload.project')=?
                AND json_extract(event,'$.payload.product')=?
                AND json_extract(event,'$.payload.summary')=?
                AND json_extract(event,'$.payload.attempt')=?""",
                (run, project, product, fact, last['attempt'])).fetchone()
            require(recorded, 'missing_reviewed_fact')
            merge_fact(state['shared'], run, fact, root)
        save(location, state)
        if not client.sender or not client.permitted(run, 0):
            return dict(result, reason='site_unbound')
        try:
            sync_handbook(client, root, location, state, folder)
        except (ValueError, OSError, KeyError, RuntimeError, subprocess.SubprocessError) as error:
            return dict(result, status='pending', reason=str(error) if isinstance(error, Refused) else 'sync_failed')
        return dict(result, status='synced', siteVersion=state['sent'])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['enable', 'disable', 'status'])
    parser.add_argument('--root', type=Path, default=Path.cwd())
    parser.add_argument('--project', required=True)
    args = parser.parse_args(argv)
    try:
        print(configure(args.root, args.project, args.action))
    except (ValueError, OSError, RuntimeError):
        parser.error('Cannot verify the current workspace and project binding')


if __name__ == '__main__':
    main()
