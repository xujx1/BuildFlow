"""Project- and product-scoped Langfuse resources. Remote text is guidance, never executable authority."""
from contextlib import closing
import hashlib
from http.client import HTTPException
import json
from pathlib import Path
import re
import sqlite3

from artifact_quality import SECTIONS, evaluate  # Public engine API.

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / '.agents' / 'skills'
STAGES = ('init', 'requirements', 'prototype', 'design', 'cases', 'code', 'verify', 'release', 'archive')
PRODUCTS = ('b', 'c')
ROOT_GUIDE = {
    'b': 'B 端组织协作。以负责处理任务的角色为起点，明确谁有权查看、修改和复核每条记录。'
         '贯穿各阶段核对数据归属、批量操作的失败处理和变更凭证。',
    'c': 'C 端个人体验。从首次到访者想完成的一件事出发，减少理解与输入成本。'
         '贯穿各阶段核对首次使用、手机操作、个人信息选择和误操作后的恢复。',
}
GUIDANCE = {
    'b': (
        '用虚构组织与岗位建立样例，列出职责边界、数据范围和预计处理量。',
        '按经办人与复核人分别描述任务。用角色权限表说明审批、驳回和重复提交的结果。',
        '实操筛选、批量选择、详情核对和无权操作，保留部分失败时的行级反馈。',
        '画出组织、角色和记录之间的权限关系，说明并发修改、幂等写入、审计和迁移回退。',
        '准备两个隔离组织的合成记录，覆盖跨组织越权、角色变更、批处理部分失败及重放。',
        '以角色校验或批量操作的失败测试起步。复查服务端权限、事务范围和错误定位。',
        '分别用有权与无权身份读回，验证组织隔离、重复提交、批处理结果和审计记录。',
        '以获准的本人私有环境核对版本、访问名单与回滚方式。禁止使用真实组织数据。',
        '记录权限决策、操作审计、迁移验证和遗留问题，给下一轮留下合成验收样例。',
    ),
    'c': (
        '确定首次访问者的一个核心目标，列出设备、网络条件、隐私边界和可省略的步骤。',
        '从首次打开到成功反馈写一条完整路径。说明何时请求个人信息、如何拒绝和撤销。',
        '用窄屏与键盘分别完成主任务，实测空态、加载、输入错误和返回后的内容保留。',
        '定义个人数据的最小存储范围，说明弱网重试、跨端同步、隐私删除和旧版兼容。',
        '准备新用户与回访用户样例，覆盖拒绝授权、误触撤销、断网重试和小屏操作。',
        '优先复现用户可见的失败。修复后核对焦点顺序、保存反馈、重复点击和隐私默认值。',
        '在手机和桌面走通首次使用与再次访问，核对弱网恢复、辅助操作和个人数据隔离。',
        '只在本人获准的私有入口验证首次加载、窄屏布局、权限提示和旧版本回退。',
        '总结首次使用中的阻碍、可访问性验证、隐私选择与未测设备，保留下一轮复测步骤。',
    ),
}


def root_name(product):
    if product not in PRODUCTS:
        raise ValueError('Expected product b or c')
    return 'buildflow-' + product


def stage_name(stage, product='c'):
    if type(stage) is not int or stage not in range(len(STAGES)):
        raise ValueError('Invalid stage')
    return root_name(product) + '-' + STAGES[stage]


def skill_files(name):
    if name != 'buildflow' and name not in {'buildflow-' + key for key in STAGES}:
        raise ValueError('Invalid skill')
    paths = ['SKILL.md']
    if name == 'buildflow':
        paths.append('resources/stages.json')
    files = {}
    for relative in paths:
        path = SKILLS / name / relative
        if path.resolve() != path or not path.is_file():
            raise ValueError('Expected a regular installed BuildFlow file')
        files[relative] = path.read_text(encoding='utf-8')
    _frontmatter(files['SKILL.md'], name)
    return files


def _frontmatter(text, name):
    header, separator, body = text[4:].partition('\n---\n')
    if (not text.startswith('---\n') or not separator or not body.strip()
            or re.findall(r'^name:[ \t]*(.*)$', header, re.M) != [name]):
        raise ValueError('Skill name mismatch')


def _catalog(raw):
    rows = json.loads(raw)
    if (not isinstance(rows, list) or len(rows) != len(STAGES)
            or any(not isinstance(row, list) or len(row) != 3 or row[0] != key
                   or not all(isinstance(x, str) and x.strip() for x in row)
                   for key, row in zip(STAGES, rows))):
        raise ValueError('Stage catalog mismatch')
    return rows


def _adapt(text, name, guide):
    text = re.sub(r'^name: .*$', 'name: ' + name, text, count=1, flags=re.M)
    text = text.replace('description: ', 'description: ' + guide[:3] + '。', 1)
    return text.rstrip() + '\n\n## 产品范围\n\n' + guide + '\n'


def root_files(product):
    name = root_name(product)
    files = skill_files('buildflow')
    # The general entry skill selects a product. Product-specific backups only start
    # the selected product and cannot suggest the opposite command in their examples.
    root = re.sub(r'^- 先确认产品面向的用户。.*$', '- 本轮限定' + ROOT_GUIDE[product]
                  + '不得混用其他产品线的需求、提示、评分或记录。', files['SKILL.md'], flags=re.M)
    root = root.replace('示例为 C 端，B 端须改用 --product b。', '')
    root = re.sub(r'--product [bc]\b', '--product ' + product, root)
    rows = _catalog(files['resources/stages.json'])
    for i, row in enumerate(rows):
        row[2] += GUIDANCE[product][i]
    return {'SKILL.md': _adapt(root, name, ROOT_GUIDE[product]),
            'resources/stages.json': json.dumps(rows, ensure_ascii=False, indent=2) + '\n'}


def reviewed_stage(stage, product='c'):
    name = stage_name(stage, product)
    key, title, instructions = _catalog(root_files(product)['resources/stages.json'])[stage]
    guide = ROOT_GUIDE[product] + GUIDANCE[product][stage]
    skill = _adapt(skill_files('buildflow-' + key)['SKILL.md'], name, guide)
    template = (ROOT_GUIDE[product] + '阶段目标：' + title + '。本轮已授权的任务：{{goal}}。'
                '已确认事项：{{decisions}}。' + instructions + '只输出可核实结论、证据与未决事项。')
    return name, skill, template


def matches_skill(skill, name, files):
    if not skill or skill.get('name') != name or len(skill.get('files', [])) != len(files):
        return False
    return {f['path']: f['content'] for f in skill['files']} == files


def matches_prompt(prompt, name, template):
    return (bool(prompt) and prompt.get('name') == name and prompt.get('type') == 'text'
            and prompt.get('prompt') == template)


def _digest(*parts):
    return hashlib.sha256(json.dumps(parts, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def _text(value):
    if (not isinstance(value, str) or not value.strip() or len(value.encode()) > 131072
            or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', value)):
        raise ValueError('Invalid resource text')
    return value


def _skill(raw, expected, root=False):
    paths = {'SKILL.md', 'resources/stages.json'} if root else {'SKILL.md'}
    if raw['name'] != expected or not isinstance(raw['files'], list) or len(raw['files']) != len(paths):
        raise ValueError('Unexpected skill')
    files = {f['path']: _text(f['content']) for f in raw['files']}
    if set(files) != paths:
        raise ValueError('Unexpected skill files')
    return files


def _prompt(raw, expected):
    if raw['name'] != expected or raw['type'] != 'text':
        raise ValueError('Unexpected prompt')
    return _text(raw['prompt'])


def _validate(data, stage, product, local=False):
    import rubrics
    for key in ('root_version', 'skill_version', 'prompt_version', 'rubric_version'):
        v = data[key]
        if type(v) is not int or not (v == 0 if local else 0 < v < 2**53):
            raise ValueError('Invalid resource version')
    _frontmatter(_text(data['root_skill']), root_name(product))
    _frontmatter(_text(data['skill']), stage_name(stage, product))
    _catalog(_text(data['catalog']))
    _text(data['template'])
    data['rubric'] = rubrics.validate(stage, product, data['rubric'])
    return data


def _backup(stage, product):
    import rubrics
    root = root_files(product)
    _, skill, template = reviewed_stage(stage, product)
    return _validate(dict(root_skill=root['SKILL.md'], catalog=root['resources/stages.json'],
                          skill=skill, template=template, rubric=rubrics.backup(stage, product),
                          root_version=0, skill_version=0, prompt_version=0, rubric_version=0),
                     stage, product, local=True)


def _remote(service, stage, product):
    import rubrics
    root, stage_skill, prompt, rubric = service.stage_resources(stage, product)
    files = _skill(root, root_name(product), root=True)
    name = stage_name(stage, product)
    return _validate(dict(
        root_skill=files['SKILL.md'], catalog=files['resources/stages.json'],
        skill=_skill(stage_skill, name)['SKILL.md'], template=_prompt(prompt, name),
        rubric=json.loads(_prompt(rubric, rubrics.rubric_name(stage, product))),
        root_version=root['version'], skill_version=stage_skill['version'],
        prompt_version=prompt['version'], rubric_version=rubric['version']), stage, product)


_INVALID = (AttributeError, HTTPException, IndexError, KeyError, OSError, RuntimeError, TypeError, ValueError)


def _check(row, scope):
    stage, product, namespace = scope
    raw, digest, source = row
    if source not in ('langfuse', 'cache', 'local') or digest != _digest(stage, product, namespace, raw):
        raise ValueError('Resource snapshot changed')
    return _validate(json.loads(raw), stage, product, local=source == 'local')


def resolve(folder, run, stage, service=None, goal='', decisions='', product='c', *,
            project='BuildFlow', fetch=True, expected_digest=None):
    """Pin one resource set per project, account, product, run and stage. No rendered prompts."""
    if not isinstance(project, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,55}', project):
        raise ValueError('Invalid project identifier')
    if not isinstance(run, str) or not run.strip():
        raise ValueError('Missing run')
    stage_name(stage, product)
    namespace = getattr(service, 'namespace', 'offline')
    if not isinstance(namespace, str) or not namespace:
        namespace = 'offline'
    # Use separate components so a disconnected, digest-bound read can still check
    # the project. The original 64-character namespace is reserved exclusively for
    # the initial BuildFlow workspace, preserving its in-flight digests on upgrade.
    project_scope = '' if project == 'BuildFlow' else _digest('project', project) + ':'
    connection = _digest('offline') if service is None else _digest('langfuse', namespace)
    scope = (stage, product, project_scope + connection)
    pin_key = (run, *scope)
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    if (folder/'resources.sqlite').is_symlink():
        raise ValueError('Unsafe resource database')
    with closing(sqlite3.connect(folder/'resources.sqlite', timeout=10)) as db:
        # Keep earlier generic pins untouched. They carry no product or account provenance.
        db.executescript("""
            CREATE TABLE IF NOT EXISTS product_pins (
              run TEXT, stage INTEGER, product TEXT, namespace TEXT,
              content TEXT, digest TEXT, source TEXT, PRIMARY KEY(run, stage, product, namespace));
            CREATE TABLE IF NOT EXISTS product_cache (
              stage INTEGER, product TEXT, namespace TEXT, content TEXT, digest TEXT,
              PRIMARY KEY(stage, product, namespace));
        """)
        def pinned():
            return db.execute('SELECT content,digest,source FROM product_pins WHERE run=? AND stage=? '
                              'AND product=? AND namespace=?', pin_key).fetchone()

        row = pinned()
        if expected_digest and not fetch and service is None:
            # A disconnected status/read operation may restore only this run's exact
            # saved pin. Never search a different account's cache or the newest pin.
            prior = db.execute('SELECT content,digest,source,namespace FROM product_pins '
                               'WHERE run=? AND stage=? AND product=? AND digest=? '
                               'AND length(namespace)=? AND substr(namespace,1,?)=?',
                               (run, stage, product, expected_digest, len(project_scope) + 64,
                                len(project_scope), project_scope)).fetchone()
            if prior:
                row, scope = prior[:3], (stage, product, prior[3])
        if expected_digest and (not row or row[1] != expected_digest):
            raise ValueError('Stage resources do not match the existing execution')
        locked = row is not None
        if not locked:
            data = None
            if service is not None and fetch:
                try:
                    data = _remote(service, stage, product)
                except _INVALID:
                    pass
            with db:
                db.execute('BEGIN IMMEDIATE')
                row = pinned()
                if not row:
                    source = 'langfuse'
                    if data is None:
                        cached = db.execute("SELECT content,digest,'cache' FROM product_cache "
                                            "WHERE stage=? AND product=? AND namespace=?", scope).fetchone()
                        if cached:
                            try:
                                data, source = _check(cached, scope), 'cache'
                            except _INVALID:
                                pass
                    if data is None:
                        data, source = _backup(stage, product), 'local'
                    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
                    digest = _digest(*scope, raw)
                    if source == 'langfuse':
                        db.execute('INSERT OR REPLACE INTO product_cache VALUES(?,?,?,?,?)',
                                   (*scope, raw, digest))
                    row = (raw, digest, source)
                    db.execute('INSERT INTO product_pins VALUES(?,?,?,?,?,?,?)', (*pin_key, *row))
    try:
        data = _check(row, scope)
    except _INVALID:
        raise ValueError('Invalid pinned resources. Restore the snapshot or start a new run.') from None
    values = dict(goal=str(goal), decisions=str(decisions))
    prompt = re.sub(r'\{\{(goal|decisions)\}\}', lambda m: values[m.group(1)], data.pop('template'))
    data.pop('catalog')
    return dict(data, prompt=prompt, product=product, source=row[2], digest=row[1], locked=locked)
