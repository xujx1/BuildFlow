"""Local BuildFlow scheduler. Codex supplies work and user decisions, Flow transports metadata."""
import argparse
import sqlite3
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import signal
import subprocess
import sys
import tempfile

import flow
from resources import SECTIONS, STAGES, evaluate, resolve

PRODUCTS = {'b': '企业业务 · 角色与权限', 'c': '个人体验 · 首次操作'}
EVENT_RESOURCES = ('root_version', 'skill_version', 'prompt_version', 'rubric_version', 'rubric')
PIN_FIELDS = EVENT_RESOURCES + ('source', 'digest', 'product')
# Only a recorded user decision may reject a version or request a revision.
FAIL_REASONS = tuple(reason for reason in flow.REASONS if reason not in ('rejected', 'revision'))


def require(ok, message):
    if not ok:
        raise ValueError(message)


def note(value, field):
    require(isinstance(value, str) and 0 < len(value.strip()) <= 4096, field + ' required (1–4096 characters)')
    return value.strip()


def under(base, path):
    """Avoid following symlinks into a different workspace or importing hidden credentials."""
    path = base / path
    require(path.resolve() == path and path.is_relative_to(base), 'Expected a project file without symlinks')
    return path


def atomic(path, data):
    under(path.parent, path)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def digest(path):
    with path.open('rb') as f:
        h = hashlib.sha256()
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
        return h.hexdigest()


def build_id(manifest):
    return hashlib.sha256(json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def environment():
    return {'python': platform.python_version(), 'platform': platform.system(),
            **{tool: bool(shutil.which(tool)) for tool in ('git', 'node', 'npm', 'lark-cli')}}


def execute(root, argv, timeout):
    """Only run the Codex-selected test argv. Never interpret an artifact or a prompt as a command."""
    require(argv and all(isinstance(a, str) for a in argv) and 1 <= timeout <= 3600, 'Invalid test or timeout')
    env = {k: os.environ[k] for k in ('PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL') if k in os.environ}
    try:
        with subprocess.Popen(argv, cwd=root, env=env, start_new_session=True,
                              stdin=subprocess.DEVNULL, stdout=sys.stderr) as proc:
            try:
                return proc.wait(timeout)
            except (subprocess.TimeoutExpired, KeyboardInterrupt) as ex:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
                if isinstance(ex, KeyboardInterrupt):
                    raise
                return 'timeout'
    except OSError:
        return 'dependency'


class Engine:
    def __init__(self, root, client):
        self.root, self.client = Path(root).resolve(), client
        require(self.root.is_dir() and client.folder.resolve() == self.root / '.local', 'Workspace mismatch')
        self.base = under(self.root, '.local/buildflow')
        self.base.mkdir(mode=0o700, exist_ok=True)

    def _bind(self):
        path=under(self.root,'.local/project.json')
        with under(self.root,'.local/project.lock').open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            if not path.exists():
                atomic(path,json.dumps(dict(project=self.client.project)).encode())
            require(json.loads(path.read_text()).get('project')==self.client.project,'Use a separate workspace for this project')

    def _directory(self, run):
        require(re.fullmatch('[0-9a-f]{32}', run), 'Invalid run')
        return under(self.base, run)

    def _new_review_required(self):
        # No CLI, environment variable or remote resource can switch off review.
        return True

    def start(self, skill, goal, mode='standard', category='site', previous=None, product='c'):
        goal = note(goal, 'goal')
        require(skill == 'buildflow', 'Explicit BuildFlow invocation required')
        require(product in PRODUCTS, 'Select product b or c')
        knowledge = ''
        # A new invocation may continue the last finished task of this session only.
        if previous is None:
            for candidate, in self.client.db.execute('SELECT run FROM sessions WHERE scope=? AND closed=1 ORDER BY rowid DESC',(self.client.scope,)):
                path=under(self._directory(candidate),'state.json')
                if not path.is_file():continue
                data=json.loads(path.read_text())
                if data.get('product','c')==product and data.get('steps') and data['steps'][-1]['state']=='completed':
                    previous=candidate
                    break
        if previous:
            require(self.client.db.execute('SELECT 1 FROM sessions WHERE run=? AND closed=1',
                                           (previous,)).fetchone(), 'Unknown previous iteration')
            # A completed summary is accessible across tasks only via an explicit project-local ID.
            prior = json.loads(under(self._directory(previous), 'state.json').read_text())
            require(prior['project'] == self.client.project and prior['run'] == previous
                    and prior['steps'][-1]['state'] == 'completed', 'Expected a completed project iteration')
            require(prior.get('product', 'c') == product, 'Cannot reuse a different product line')
            knowledge = prior['steps'][-1]['knowledge']
        self._bind()
        run = self.client.start(skill, mode, category, previous)
        self.directory = self._directory(run)
        self.directory.mkdir(mode=0o700)
        self.data = dict(run=run, project=self.client.project, goal=goal, mode=mode, category=category,
                         review_required=self._new_review_required(),
                         product=product, previous=previous, knowledge=knowledge, questions=[], steps=[])
        self._save()
        self.client.kick(run)
        return self.act(run, 'resume')

    @property
    def step(self):
        return self.data['steps'][-1]

    @property
    def stage(self):
        return self.step['stage']

    def _folder(self, step):
        return under(self.directory, '{stage:02d}-{attempt:03d}'.format(**step))

    def _save(self):
        atomic(self.directory / 'state.json', json.dumps(self.data, ensure_ascii=False, indent=2).encode())

    def _publish(self):
        """Replay an interrupted transition, avoiding a second event after SQLite commit."""
        pending = self.data['pending']
        run = self.data['run']
        events = self.client.db.execute('SELECT event FROM queue WHERE run=? AND seq>?', (run, pending['after']))
        args = pending['args']
        if 'product' not in args:  # Interrupted pre-product release.
            args.update(self._event_resources(args['state']))
        if args['stage'] == 8 and args['state'] == 'completed':
            self.client.require_accepted_if_reviewed(self.data['run'])
        if not any(all(json.loads(body)['payload'].get(k) == args[k]
                       for k in ('stage', 'attempt', 'state')) for body, in events):
            self.client.stage(run, **args)
        del self.data['pending']
        self._save()
        self.client.kick(run)

    def _event_resources(self, state):
        fields = dict(product=self.data['product'])
        if state != 'skipped':
            if 'rubric' not in self.step.get('resource', {}):
                self._instructions(self.stage)
            fields['resource_source']=self.step['resource']['source']
            fields.update({k: self.step['resource'][k] for k in EVENT_RESOURCES})
        return fields

    def _emit(self, state, reason=None, evaluation=None):
        self.step.update(state=state, reason=reason)
        args = dict(stage=self.stage, attempt=self.step['attempt'], state=state, reason=reason,
                    **self._event_resources(state))
        requirement=next((s for s in reversed(self.data['steps']) if s['stage']==1),None)
        if requirement:args['requirement_version']=requirement['attempt']
        if self.stage in (1,2) and 'approved' in self.step and (state=='done' or reason=='rejected'):
            args['decision']='accepted' if self.step['approved'] else 'rejected'
        if self.stage==6 and state=='done' and self.step.get('package_digest'):
            args['package_digest']=self.step['package_digest']
        if self.stage==7:
            if state=='skipped':
                decision=self.step.get('decision','')
                args['skip_reason']=('local' if re.search(r'本机|本地|local',decision,re.I)
                                     else 'deferred' if re.search(r'稍后|暂|延后|推迟|defer',decision,re.I) else 'declined')
            if state=='done' and type(self.step.get('version')) is int:
                args.update(release_url=self.step['url'],build_digest=self.step['build'])
            if self.step.get('authorized'):args['decision']='authorized'
            if type(self.step.get('version')) is int:args['release_version']=self.step['version']
        if 'change_code' in self.step:
            args.update({k: self.step[k] for k in ('from_stage', 'from_attempt', 'change_code')})
        independent = self.step.get('independent_review')
        if independent:
            args.update(reviewer_score=independent['score'], reviewer_passed=independent['passed'])
            if independent.get('checks'):
                args['reviewer_checks'] = sum(1 << row['index'] for row in independent['checks'] if row['passed'])
        if evaluation:
            self.step['evaluation'] = evaluation
            args.update(quality=evaluation['score'], checks=evaluation['mask'])
        if self.step.get('revision'):
            args['revision'] = self.step['revision']
        seq = self.client.db.execute('SELECT coalesce(max(seq),0) FROM queue WHERE run=?',
                                     (self.data['run'],)).fetchone()[0]
        self.data['pending'] = dict(after=seq, args=args)
        self._save()
        self._publish()

    def _instructions(self, stage, remote=False):
        decisions = [q['answer'] for q in self.data['questions'] if q.get('answer')]
        decisions.extend('用户追加或修订需求：' + s['requested_change']
                         for s in self.data['steps'] if 'requested_change' in s)
        latest = {s['stage']: s for s in self.data['steps']}
        decisions.extend(s['decision'] for i, s in latest.items() if s.get('approved') and i <= stage)
        # Namespace depends on the selected service even when network access is disabled.
        original = next((s['resource'] for s in reversed(self.data['steps'])
                         if s['stage'] == stage and 'product' in s.get('resource', {})), {})
        result = resolve(self.client.folder, self.data['run'], stage,
                         self.client.service, self.data['goal'], '\n'.join(decisions) or '暂无',
                         project=self.client.project, product=self.data['product'], fetch=remote and not original,
                         expected_digest=original.get('digest'))
        require(result['product'] == self.data['product'], 'Resource product mismatch')
        pin = {k: result[k] for k in PIN_FIELDS}
        if original:
            require(pin == original, 'Cannot switch resource versions mid-stage')
        self.step['resource'] = pin
        return result

    def _enter(self, i, requested_change=None):
        steps = self.data['steps']
        attempt = 1 + sum(s['stage'] == i for s in steps)
        step = dict(stage=i, key=STAGES[i], attempt=attempt, state='new')
        if requested_change:
            step.update(requested_change=requested_change, change_code=self.data.pop('revision_kind','revision'),
                        from_stage=self.stage, from_attempt=self.step['attempt'])
        if i == 5:
            previous = steps[-1]
            step['preflight'] = {}
            # Keep the failing case across retries of this repair, never across a new requirement.
            if previous['stage'] in (5, 6) and previous.get('original_case'):
                step['original_case'] = previous['original_case']
            if (previous['stage'] == 5 and previous.get('preflight') and previous.get('green') == 0
                    and previous['reason'] in ('test', 'build', 'timeout', 'dependency')
                    and self._code(previous['implementation']) == previous['implementation']
                    and self._code(previous['scripts']) == previous['scripts']):
                # An environment retry may rebuild identical code. Never copy the build or test result.
                for key in ('baseline', 'scripts', 'red', 'red_command', 'green', 'green_command', 'implementation'):
                    step[key] = previous[key]
                step['reused_from'] = previous['attempt']
        steps.append(step)
        folder = self._folder(step)
        folder.mkdir(mode=0o700, exist_ok=True)
        if i in (3, 4) and self.data['mode'] == 'quick':
            step['decision'] = 'quick'
            self._emit('skipped')
            return
        self._instructions(i, remote=True)
        headings = SECTIONS.get(i, {1: ('使用者与目标', '约束与决定', '验收标准'), 2: ('关键交互', '实测结果'),
                                    5: ('实现范围', '测试与审查'), 7: ('私有发布', '核验与回退'),
                                    8: ('交付复盘', '未决事项与后续行动')}.get(i, ()))
        template = '# ' + STAGES[i] + '\n' + ''.join('\n## ' + h + '\n\n' for h in headings)
        if i == 0:
            step['environment'] = dict(environment(), product=self.data['product'])
            template = ('# 项目初始化\n\n已核对本轮个人项目的本机工具可用性。\n\n'
                        + PRODUCTS[self.data['product']] + ' · ' + self.data['category']
                        + ' · ' + self.data['mode'] + '\n\n'
                        + '\n'.join('- ' + k + ' · ' + str(v) for k, v in step['environment'].items()))
        if i == 8:
            template += '\n## 阶段记录\n\n' + '\n'.join(
                '- {key} · {attempt} · {state} · '.format(**s) + s.get('sync', '—') for s in steps[:-1])
        atomic(folder / 'draft.md', template.encode())
        if i == 7:
            self._emit('waiting', 'approval')
        elif i == 1 and any(not q.get('answer') for q in self.data['questions']):
            self._emit('waiting', 'requirements')
        else:
            self._emit('running')

    def _archive(self, step):
        from artifacts import archive_stage
        files = self._files(step)
        self._verify_seal(step)
        if step.get('review_request'):
            self._require_review_pass(step)
        try:
            result = archive_stage(self.client, self.data['run'], step['stage'], step['attempt'],
                                   root=self.root, document=files[0],
                                   prototype=files[1] if len(files) > 1 else None,
                                   preview=files[2] if len(files) > 1 else None)
            if result['status'] == 'disabled' and step.get('sync') in ('pending', 'failed'):
                step['sync_error'] = 'AuthorizationDisabled'
                self._save()
                return
            step['sync'] = result['status']
            step.pop('sync_error', None)
        except Exception as error:
            # Upload is independent of task success. Expose the exception type only.
            step.update(sync='failed', sync_error=type(error).__name__)
        self._save()
        self.client.kick(self.data['run'])

    def _advance(self):
        if not self.data['steps']:
            self._enter(0)
        if self.step['state'] == 'superseded':
            self._enter(1, self.data.pop('pending_revision'))
        if self.step['state'] == 'failed' and 'next_stage' in self.step:
            self._enter(self.step['next_stage'])
        if self.stage == 8 and self.step['state'] == 'running' and self.step.get('evaluation', {}).get('passed'):
            self._finish()
        if (self.stage in (1, 2) and self.step['state'] == 'waiting' and self.step['reason'] == 'approval'
                and self.data.get('review_required') and 'review_request' not in self.step):
            self._request_review()
        if self.stage == 0 and self.step['attempt'] == 1 and self.step['state'] == 'running':
            self._submit()
        while self.step['state'] in ('done', 'skipped'):
            if self.step['state'] == 'done' and 'sync' not in self.step:
                self._archive(self.step)
            self._enter(self.stage + 1)

    def _files(self, step):
        folder = self._folder(step)
        names = [step['key'] + '.md']
        if step['stage'] == 1:
            names.extend(('prototype.html', 'preview.png'))
        return [under(folder, n) for n in names]

    def _verify_seal(self, step):
        require([digest(p) for p in self._files(step)] == step.get('seal'), 'Artifact changed since submission')

    def _input(self, name, code=False):
        p = under(self.root, name)
        parts = p.relative_to(self.root).parts
        require(not any(s in ('.git', '.buildflow', 'node_modules') or s.startswith('.env') for s in parts)
                and ('.local' not in parts or (not code and p.is_relative_to(self.directory))),
                'Restricted input')
        require(not p.exists() or (p.is_file() and p.stat().st_nlink == 1), 'Expected a regular file')
        return p

    def _import(self, source, target):
        path = self._input(source)
        require(path.suffix.lower() == target.suffix, 'Expected ' + target.suffix + ' artifact')
        limit = 512_000 if target.suffix == '.md' else 12_000_000
        require(path.is_file() and 0 < path.stat().st_size <= limit, 'Invalid artifact size')
        atomic(target, path.read_bytes())

    def _latest(self, i):
        return next(s for s in reversed(self.data['steps']) if s['stage'] == i)

    def _code(self, targets):
        result = {}
        for name in targets:
            p = self._input(name, code=True)
            result[str(p.relative_to(self.root))] = digest(p) if p.exists() else None
        return result

    def _test_scripts(self, argv, targets):
        """Pin explicit local test files including executable scripts and absolute path arguments."""
        scripts = set()
        for arg in argv:
            value = arg.split('=', 1)[-1] if arg.startswith('-') else arg
            path = self.root / value
            try:
                resolved = path.resolve()
                if not resolved.is_relative_to(self.root):
                    continue
                # Normalize harmless dot segments, but do not allow a link to change the input later.
                absolute = Path(os.path.abspath(path))
                if absolute.is_relative_to(self.root):
                    require(absolute == resolved, 'Linked test input')
                name = str(resolved.relative_to(self.root))
                require(name not in targets, 'Test input cannot also be an implementation target')
                if resolved.is_file():
                    scripts.add(name)
            except OSError as error:
                if error.errno != errno.ENAMETOOLONG:
                    raise
        return self._code(sorted(scripts))

    def _integration_scripts(self, argv):
        # A command can take the executable under test as an argument. Its contents
        # are pinned per build and must be allowed to change across a repair.
        code = self._latest(5)
        scripts = self._test_scripts(argv, ())
        for path in (*code['implementation'], *code.get('preflight', {}).get('artifact', {})):
            scripts.pop(path, None)
        return scripts

    def _verify_code(self, rebuilding=False):
        for step in reversed(self.data['steps']):
            if step['stage']==5:break
            if step['stage']==6:
                if step.get('package_digest'):
                    require(digest(self._input(step['package_path']))==step['package_digest'],'Package changed since verification')
                break
        code = self._latest(5)
        sealed = code['implementation']
        require(self._code(code['scripts']) == code['scripts'], 'Test file changed. Return to coding and retest.')
        require(self._code(sealed) == sealed, 'Implementation changed. Return to coding and retest.')
        checks = code.get('preflight', {})
        if checks and not rebuilding:
            require(checks['build_id'] == build_id(sealed), 'Stale build identity')
            if 'artifact' in checks:
                require(self._code(checks['artifact']) == checks['artifact'], 'Build artifact changed. Rebuild and retest.')
            scripts = checks.get('scripts', {})
            require(self._code(scripts) == scripts, 'Integration test changed. Rebuild and retest.')

    def _receipt(self):
        manifest = self._latest(5)['implementation']
        build = build_id(manifest)
        path = self._folder(self.step) / 'receipt.json'
        binding = dict(run=self.data['run'], attempt=self.step['attempt'], build=build)
        return dict(path=str(path.relative_to(self.root)), binding=binding,
                    fields=[*binding, 'audience', 'deployment', 'version', 'url', 'status', 'verified'],
                    instructions='使用当前回执格式。将 binding 的三个字段写在 JSON 顶层，补齐本人私有发布的真实回执。'
                                 'deployment 为部署 ID，version 为已核验的站点版本号或版本 ID，禁止复用旧回执。')

    def _read_receipt(self, receipt):
        spec = self._receipt()
        path = self._input(receipt)
        require(path == self.root / spec['path'] and path.is_file() and path.stat().st_size <= 8192,
                'Expected this attempt’s receipt.json')
        result = json.loads(path.read_text())
        require(isinstance(result, dict) and set(result) == set(spec['fields'])
                and type(result['attempt']) is int
                and all(result[k] == v for k, v in spec['binding'].items()),
                'Receipt must match this run, release attempt and tested build')
        version = result['version']
        require(result['audience'] == 'private' and result['status'] == 'succeeded'
                and result['verified'] is True
                and isinstance(result['url'], str) and isinstance(result['deployment'], str)
                and re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site/?', result['url'])
                and re.fullmatch(r'[a-zA-Z0-9_-]{1,160}', result['deployment'])
                and (type(version) is int and version > 0 or
                     isinstance(version, str) and re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}', version)),
                'Unverified private deployment or missing version')
        return result

    def _claim_deployment(self, *, preflight=False):
        # A process can resume the very same submission after a crash. No other run or attempt
        # can claim the deployment or the site/version pair, even from a concurrent process.
        s = self.step
        version = str(s['version'])
        if version.isdecimal():
            version = str(int(version))
        claim = (self.data['run'], s['attempt'], s['build'], s['deployment'], s['url'].rstrip('/'), version)
        with self.client.db as db:
            db.execute("""CREATE TABLE IF NOT EXISTS deployment_receipts(
                run TEXT, attempt INTEGER, build TEXT, deployment TEXT UNIQUE, site TEXT, version TEXT,
                PRIMARY KEY(run,attempt), UNIQUE(site,version))""")
            if preflight:
                row = db.execute('SELECT * FROM deployment_receipts WHERE deployment=? OR (site=? AND version=?)',
                                 claim[3:]).fetchone()
                require(row is None or row == claim, 'Deployment or site version already claimed')
                return
            db.execute('INSERT OR IGNORE INTO deployment_receipts VALUES (?,?,?,?,?,?)', claim)
            row = db.execute('SELECT * FROM deployment_receipts WHERE run=? AND attempt=?', claim[:2]).fetchone()
            require(row == claim, 'Deployment or site version already claimed')

    def _evaluate(self, evidence, *, candidate=False):
        return evaluate(self.stage, dict(evidence, product=self.data['product']),
                        rubric=self.step['resource']['rubric'], candidate=candidate)

    def _grade(self, *, candidate=False):
        s = self.step
        self._verify_seal(s)
        evidence = dict(s, text=self._files(s)[0].read_text(), goal=self.data['goal'], mode=self.data['mode'])
        if self.stage in (1, 2):
            self._verify_seal(self._latest(1))
            evidence.update(html=True, preview=True)
            if self.stage == 1:
                from artifacts import LINKS
                evidence['text'] = evidence['text'].removesuffix(LINKS)
        if self.stage == 8:
            self.client.require_accepted_if_reviewed(self.data['run'])
            last = [self._latest(i) for i in range(8)]
            evidence.update(completed=[s['stage'] for s in last if s['state'] == 'done'],
                            skipped=[s['stage'] for s in last if s['state'] == 'skipped'])
        return self._evaluate(evidence, candidate=candidate)

    def _require_review_pass(self, step):
        result = step.get('independent_review', {})
        require(result.get('passed') is True and result.get('review_id')
                and result['review_id'] == step.get('review_request', {}).get('review_id'),
                'Independent review required')

    def _request_review(self):
        from review import prepare
        s = self.step
        candidate = self.stage in (1, 2)
        grade = self._grade(candidate=candidate)
        missing = grade['draft_issues' if candidate else 'issues']
        require(not missing, 'Missing evidence: ' + ', '.join(missing))
        if self.stage >= 5:
            self._verify_code()
        if self.stage == 7:
            self._claim_deployment(preflight=True)
        s['review_request'] = prepare(self.root, self.data, s, self._instructions(self.stage), self._files(s))
        self._emit('waiting', 'review')

    def _review(self, response):
        from review import accept
        s = self.step
        require(s['state'] == 'waiting' and s['reason'] == 'review' and s.get('review_request')
                and not s.get('independent_review'), 'No independent review pending')
        self._verify_seal(s)
        if self.stage >= 5:
            self._verify_code()
        if self.stage == 7:
            receipt = self._read_receipt(self._receipt()['path'])
            require(all(s.get(k) == v for k, v in receipt.items()), 'Deployment receipt changed during review')
        result = accept(self.root, self.data, s, self._instructions(self.stage), self._files(s),
                        self._input(response))
        s['independent_review'] = result
        if not result['passed']:
            self._emit('failed', 'review')
        elif self.stage in (1, 2):
            self._emit('waiting', 'approval')
        else:
            self._finish()

    def _finish(self):
        if self.data.get('review_required') or self.step.get('review_request'):
            self._require_review_pass(self.step)
        grade = self._grade()
        require(grade['passed'], 'Missing evidence: ' + ', '.join(grade['issues']))
        if self.stage == 7:
            self._claim_deployment()
        if self.stage == 8:
            self._verify_code()
            # Resume finalization safely if the process exits during document upload.
            self.step.update(state='running', reason=None, evaluation=grade)
            self._save()
            if 'sync' not in self.step:
                self._archive(self.step)
            self._verify_code()
            self._emit('completed', evaluation=grade)
        else:
            self._emit('done', evaluation=grade)

    def _submit(self, file=None, html=None, preview=None, review=None, changed=None,
                revision=None, receipt=None, knowledge=None, package=None):
        s, i = self.step, self.stage
        require(s['state'] == 'running', 'Cannot submit outside an active stage')
        require(all(q.get('answer') for q in self.data['questions']), 'Resolve outstanding questions')
        files = self._files(s)
        self._import(file or self._folder(s) / 'draft.md', files[0])
        if package is not None:
            import zipfile
            require(i==6, 'Package belongs to verification')
            bundle=self._input(package)
            require(bundle.suffix=='.zip' and bundle.is_file() and bundle.stat().st_size<=128_000_000, 'Expected release ZIP')
            with zipfile.ZipFile(bundle) as z:
                require(any(f.file_size for f in z.infolist()) and sum(f.file_size for f in z.infolist())<=512_000_000
                        and all(not f.filename.startswith('/') and '..' not in Path(f.filename).parts
                                and not any(k.startswith(('.env','.local','.git')) for k in Path(f.filename).parts)
                                for f in z.infolist()) and z.testzip() is None,'Invalid package')
            s.update(package_digest=digest(bundle),package_path=package)
        if i == 1:
            from artifacts import prepare_prototype
            require(html, 'Supply an interactive product prototype')
            self._import(html, files[1])
            if preview:
                self._import(preview, files[2])
            prepare_prototype(self.root, files[0], files[1], files[2] if preview else None)
        if i in (2, 5, 6):
            s['review'] = note(review, 'review')
        if i == 5:
            require(s.get('green') == 0 and changed, 'Reproduce, fix and test first')
            if 'preflight' in s:
                checks = s['preflight']
                require(checks.get('build') == 0, 'Run check RUN build -- <build command> first')
                require(not s.get('original_case') or checks.get('retest') == 0, 'Run check RUN retest for the original failure')
                require(checks.get('integration') == 0, 'Run check RUN integration --scope <scope> -- <integration command>')
            self._verify_code()
            require(self._code(changed) == s['implementation'], 'Supply the exact tested changes')
            s['changed'] = list(s['implementation'])
            if revision:
                require(re.fullmatch('[a-f0-9]{7,40}', revision), 'Invalid Git revision')
                project = subprocess.check_output(['git', 'rev-parse', '--show-toplevel'],
                                                  cwd=self.root, text=True).strip()
                require(Path(project).resolve() == self.root, 'Git project root mismatch')
                commit = subprocess.check_output(['git', 'rev-parse', '--verify', revision + '^{commit}'],
                                                 cwd=self.root, text=True).strip()
                subprocess.run(['git', 'merge-base', '--is-ancestor', commit, 'HEAD'], cwd=self.root, check=True)
                subprocess.run(['git', '--literal-pathspecs', 'diff', '--quiet', commit, '--', *s['changed']],
                               cwd=self.root, check=True)
                subprocess.run(['git', '--literal-pathspecs', 'ls-files', '--error-unmatch', '--', *s['changed']], cwd=self.root,
                               check=True, stdout=subprocess.DEVNULL)
                s['revision'] = commit
        if i in (6, 7):
            self._verify_code()
        if i == 6 and self.data['mode'] == 'professional':
            require(s.get('regression') == 0, 'Professional mode requires a separate regression check')
        if i == 7:
            require(s.get('authorized') and receipt, 'Expected an authorized private deployment receipt')
            s.update(self._read_receipt(receipt))
        if i == 8:
            s['knowledge'] = note(knowledge, 'knowledge')
        s['seal'] = [digest(p) for p in files]
        if self.data.get('review_required'):
            self._request_review()
        elif i in (1, 2):
            missing = self._grade(candidate=True)['draft_issues']
            require(not missing, 'Missing evidence: ' + ', '.join(missing))
            self._emit('waiting', 'approval')
        else:
            self._finish()

    def _preflight(self, kind, argv, signature, timeout, artifact, scope):
        s = self.step
        require(self.stage == 5 and s['state'] == 'running' and s.get('green') == 0 and 'preflight' in s,
                'Run preflight after green in the active coding attempt')
        self._verify_code(rebuilding=kind == 'build')
        original = s.get('original_case')
        scripts = {}
        if kind == 'build':
            require(signature != s['green_command'], 'Supply a distinct project build')
            if artifact:
                output = self._input(artifact, code=True)
                previous = output.stat() if output.exists() else None
                name = str(output.relative_to(self.root))
                require(name not in s['implementation'] and name not in s['scripts'],
                        'Build output must be separate from source and test inputs')
            checks = s['preflight'] = dict(build_id=build_id(s['implementation']))
        else:
            checks = s['preflight']
            require(checks.get('build') == 0, 'Complete the build before integration checks')
            scripts = self._integration_scripts(argv)
            if kind == 'retest':
                require(original and signature == original['command'] and scripts == original['scripts'],
                        'Re-run the original failed command with unchanged test files')
            else:
                require(not original or checks.get('retest') == 0, 'Run the original retest first')
                require(signature not in (s['green_command'], checks['build_command']),
                        'Run a distinct integration check')
                checks['scope'] = note(scope, 'integration scope')
        # An interrupted rebuild or rerun must not leave a previously passing handoff.
        checks.pop('integration', None)
        checks.pop('integration_command', None)
        if kind == 'retest':
            checks.pop('retest', None)
        self._save()
        result = execute(self.root, argv, timeout)
        checks[kind], checks[kind + '_command'] = result, signature
        if result == 0 and artifact:
            output = self._input(artifact, code=True)
            current = output.stat() if output.is_file() else None
            if not current or not current.st_size or (previous and previous.st_ino == current.st_ino
                                                       and previous.st_mtime_ns == current.st_mtime_ns):
                checks['artifact_error'] = 'Expected a fresh, nonempty build output'
                self._emit('failed', 'build', self._evaluate(s))
                return
            checks['artifact'] = self._code([artifact])
        if result != 0:
            if kind == 'integration' and isinstance(result, int):
                s['original_case'] = dict(command=signature, scripts=scripts, stage=5, attempt=s['attempt'])
            reason = result if isinstance(result, str) else ('build' if kind == 'build' else 'test')
            self._emit('failed', reason, self._evaluate(s))
            return
        if kind != 'build':
            require(self._integration_scripts(argv) == scripts, 'Integration check modified its test')
            checks.setdefault('scripts', {}).update(scripts)
        self._verify_code()
        self._save()
        self.client.kick(self.data['run'])

    def _check(self, kind, argv, target=None, timeout=300, artifact=None, scope=None):
        s = self.step
        require(not artifact or kind == 'build', 'Artifact belongs to build')
        require(not scope or kind == 'integration', 'Scope belongs to integration')
        signature = hashlib.sha256(json.dumps(argv).encode()).hexdigest()
        if kind in ('build', 'integration', 'retest'):
            return self._preflight(kind, argv, signature, timeout, artifact, scope)
        require(s['state'] == 'running' and ((self.stage == 5 and kind in ('red', 'green'))
                or (self.stage == 6 and kind in ('test', 'regression'))), 'Check does not match active stage')
        if kind == 'red':
            if 'reused_from' in s:
                for key in ('reused_from', 'red', 'green', 'green_command', 'implementation'):
                    s.pop(key)
                s['preflight'] = {}
            require(target and 'red' not in s, 'Red check requires initial implementation targets')
            s['baseline'] = self._code(target)
            s['scripts'] = self._test_scripts(argv, s['baseline'])
        if kind == 'green':
            require(s.get('red_command') == signature, 'Re-run the same test after red')
            require(self._test_scripts(argv, s['baseline']) == s['scripts'],
                    'Red test file changed. Start another attempt.')
            before = self._code(s['baseline'])
            require(all(v and s['baseline'][k] != v for k, v in before.items()), 'Expected implementation changes')
        if kind == 'regression':
            require(s.get('test') == 0 and signature != s['test_command'], 'Run a distinct regression after test')
        if self.stage == 6:
            self._verify_code()
            scripts = self._integration_scripts(argv)
        result = execute(self.root, argv, timeout)
        s[kind], s[kind + '_command'] = result, signature
        if result != (1 if kind == 'red' else 0):
            if self.stage == 6 and isinstance(result, int):
                s['original_case'] = dict(command=signature, scripts=scripts, stage=6, attempt=s['attempt'])
            self._emit('failed', result if isinstance(result, str) else 'test', self._evaluate(s))
            return
        if kind in ('red', 'green'):
            require(self._test_scripts(argv, s['baseline']) == s['scripts'], 'The test rewrote its own input')
        if kind == 'green':
            require(before == self._code(before), 'Implementation was modified by the test')
            s['implementation'] = before
            if 'preflight' in s:
                s['preflight'] = {}
        self._save()
        self.client.kick(self.data['run'])

    def _respond(self, action, decision=None, question=None, number=None, audience=None, reason=None):
        s, i = self.step, self.stage
        state = s['state']
        if action in ('approve', 'reject', 'revise', 'add', 'authorize', 'skip', 'answer'):
            decision = note(decision, 'decision')
        if action == 'ask':
            require(i == 1 and (state == 'running' or (state == 'waiting' and s['reason'] == 'requirements')),
                    'Cannot ask here')
            self.data['questions'].append(dict(question=note(question, 'question')))
            self._emit('waiting', 'requirements')
        elif action == 'answer':
            questions = self.data['questions']
            require(i == 1 and state == 'waiting' and s['reason'] == 'requirements'
                    and number and 1 <= number <= len(questions)
                    and 'answer' not in questions[number - 1], 'Question not pending')
            questions[number - 1]['answer'] = decision
            if all(q.get('answer') for q in questions):
                self._emit('running')
            else:
                self._save()
                self.client.kick(self.data['run'])
        elif action in ('approve', 'reject'):
            require(i in (1, 2) and state == 'waiting' and s['reason'] == 'approval' and s.get('seal'),
                    'No submitted version pending approval')
            s.update(decision=decision, approved=action == 'approve')
            if action == 'approve':
                self._finish()
            else:
                s['next_stage'] = 1
                self._emit('failed', 'rejected')
        elif action in ('revise','add'):
            require(1 <= i <= 7 and not any(
                'deployment' in step or under(self._folder(step), 'receipt.json').exists()
                for step in self.data['steps'] if step['stage'] == 7
            ), 'Can only revise requirements before deployment in stages 1–7')
            self.data['revision_kind']='addition' if action=='add' else 'revision'
            if state == 'failed':
                self._enter(1, decision)
            else:
                # Persist the handoff with the outgoing event so resume can finish it exactly once.
                self.data['pending_revision'] = decision
                self._emit('superseded', 'revision')
        elif action in ('authorize', 'skip'):
            require(i == 7 and state == 'waiting' and s['reason'] == 'approval', 'No release decision pending')
            self._verify_code()
            s['decision'] = decision
            if action == 'authorize':
                require(audience == 'private', 'Only private releases allowed')
                s.update(authorized=True, approved=True)
                self._emit('running')
            else:
                self._emit('skipped')
        elif action == 'retry':
            require(state == 'failed', 'Retry only a failed stage')
            self._enter(i)
        elif action == 'repair':
            require(i in (6, 7, 8) and state in ('running', 'waiting', 'failed'),
                    'Repair during verification, release or archive')
            if state != 'failed':
                s['next_stage'] = 5
                self._emit('failed', 'build')
            else:
                self._enter(5)
        elif action == 'fail':
            require(state in ('running', 'waiting') and reason in FAIL_REASONS, 'Failure reason required')
            self._emit('failed', reason, self._evaluate(s))
        elif action == 'pause':
            require(state == 'running' and reason == 'interrupted', 'Pause only an active stage')
            self._emit('waiting', reason)
        elif action == 'resume':
            if state == 'waiting' and s['reason'] == 'interrupted':
                self._emit('running')
        else:
            raise ValueError('Unknown action')

    def _checkpoint(self, retry=False):
        # OpenSpec is maintained by local opt-in only. A failed projection cannot undo a task event.
        try:
            from specs import sync
            self.data['openspec'] = sync(self.root, self.data, self.client.session_id)
        except (ImportError, OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
            self.data['openspec'] = dict(status='failed', error=type(error).__name__)
        if self.data['steps'] and self.step['state']=='completed':
            try:
                from knowledge import publish
                self.data['knowledge_index']=publish(self.client,self.data['run'],self.data)
            except (OSError,ValueError,KeyError,RuntimeError) as error:
                self.data['knowledge_index']=dict(status='pending',reason=type(error).__name__)
        if not self.data.get('handbook') or self.step['state']=='completed' or retry:
            try:
                from knowledge import handbook
                self.data['handbook'] = handbook(self.client, self.data)
            except (OSError, ValueError, TypeError, KeyError, RuntimeError, sqlite3.Error):
                self.data['handbook'] = dict(status='pending', reason='workspace_check')
        self._save()
        return self._view()

    def _view(self):
        d = self.data
        view = {k: d[k] for k in ('run', 'project', 'product', 'mode', 'category', 'previous', 'knowledge', 'questions')}
        view['delivery'] = self.client.delivery(d['run'])
        if view['delivery']['site'] in ('unconfigured','unbound'):
            view['delivery']['warning']='站点未配置或未绑定本次执行。事件仅保存在本机。请核对工作区站点连接。'
        view['review_required'] = d.get('review_required', False)
        view['handbook'] = d.get('handbook', dict(status='uninitialized'))
        view['knowledge_index']=d.get('knowledge_index',dict(status='disabled'))
        view['openspec'] = d.get('openspec', dict(status='disabled'))
        view['history'] = [{k: step[k] for k in ('stage', 'attempt', 'state', 'reason', 'sync', 'sync_error',
                                                 'revision', 'review_request', 'independent_review',
                                                 'from_stage', 'from_attempt', 'change_code', 'requested_change')
                            if k in step} for step in d['steps']]
        view['pending_event'] = 'pending' in d
        if not d['steps']:
            return view
        s = self.step
        view.update({k: s[k] for k in ('stage', 'key', 'attempt', 'state', 'reason', 'red', 'green',
                                       'test', 'regression', 'changed', 'revision', 'review_request',
                                       'independent_review', 'from_stage', 'from_attempt', 'change_code',
                                       'requested_change') if k in s})
        if self.stage == 5 and 'preflight' in s:
            view['preflight'] = s['preflight']
            view['preflight_instruction'] = ('绿灯后执行 check RUN build [--artifact 产物文件] -- 构建命令。'
                '有 original_case 时先用 check RUN retest -- 原失败命令。'
                '再用 check RUN integration --scope 测试范围 -- 相关集成命令，全部通过后提交。')
            for key in ('original_case', 'reused_from'):
                if key in s:
                    view[key] = s[key]
        if self.stage == 6 and 'preflight' in self._latest(5):
            view['handoff'] = self._latest(5)['preflight']
            view['handoff_instruction'] = '核对本轮构建和测试范围，独立执行集成验证。若有退回用例，先复测原失败场景。'
        if s['state'] == 'waiting' and s['reason'] == 'review':
            view['review_instruction'] = ('向独立的只读 Codex 子代理提供 review_request.packet，请其按固定评分规则逐项核实。'
                                          '将子代理的原始结构化结果保存到包内 response 指定的路径，再执行 '
                                          'review RUN --response 回执路径。需求和原型仍需用户本人确认。')
        view['draft'] = str((self._folder(s) / 'draft.md').relative_to(self.root))
        view['environment'] = d['steps'][0]['environment']
        if s.get('seal'):
            view['documents'] = [str(p.relative_to(self.root)) for p in self._files(s)]
        if self.stage == 2:
            view['prototype'] = str(self._files(self._latest(1))[1].relative_to(self.root))
        if self.stage == 7:
            view['receipt'] = self._receipt()
        if s['state'] in ('running', 'waiting', 'failed'):
            if 'product' not in s.get('resource', {}) or not s['resource'].get('digest'):
                view['resource_error'] = 'Legacy stage without a product pin. Resume to select resources.'
                return view
            try:
                view.update(self._instructions(self.stage))
            except ValueError:
                view['resource_error'] = 'Pinned resources unavailable. Restore the original configuration.'
        return view

    def act(self, run, action, **args):
        self.client.session(run, flush=True)
        self.directory = self._directory(run)
        if action!='status':self._bind()
        with under(self.directory, 'task.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.data = json.loads(under(self.directory, 'state.json').read_text())
            require(self.data['run'] == run and self.data['project'] == self.client.project, 'Run mismatch')
            require(self.data.setdefault('product', 'c') in PRODUCTS, 'Invalid stored product')
            if action == 'status':
                return self._view()
            if action == 'sync':
                require('pending' not in self.data, 'Resume interrupted action before synchronization')
                from feishu_mcp import authorized, checked, load
                config=checked(self.root,self.client.folder/'approved.json')
                enabled=config.exists() and authorized(load(config),self.root,self.client.project,run)
                for step in self.data['steps']:
                    retry=step.get('sync') in ('pending', 'failed')
                    backfill=enabled and step.get('sync')=='disabled' and step['state'] in ('done','completed')
                    if retry or backfill:
                        self._archive(step)
                return self._checkpoint(retry=True)
            if action == 'resume':
                if self.client.db.execute('SELECT closed FROM sessions WHERE run=?', (run,)).fetchone()[0] == 0:
                    self.client.renew(run)
                if 'pending' in self.data:
                    self._publish()
                self._advance()
                if self.step['state'] == 'completed':
                    return self._checkpoint()
                self.client.kick(run)
            else:
                self.client.session(run)
                require(self.data['steps'] and 'pending' not in self.data and 'next_stage' not in self.step
                        and not (self.stage == 8 and self.step.get('evaluation', {}).get('passed')
                                 and action != 'repair')
                        and self.step['state'] in ('running', 'failed', 'waiting'), 'Resume interrupted action')
            self._instructions(self.stage)  # Check the original stage pin before accepting more work.
            if action == 'submit':
                self._submit(**args)
            elif action == 'review':
                self._review(**args)
            elif action == 'check':
                self._check(**args)
            elif action == 'assess':
                self.client.assess(run,args['data'])
                return self._view()
            elif action == 'usage':
                turn = note(args.get('turn'), 'turn ID')
                self.client.observe_usage(run, args['usage'], turn=turn)
                self.client.kick(run)
            else:
                self._respond(action, **args)
            self._advance()
            return self._checkpoint()


def main(argv):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root', type=Path, default=Path.cwd())
    p.add_argument('--project', default=os.getenv('BF_PROJECT', 'BuildFlow'))
    subs = p.add_subparsers(dest='action', required=True)
    start = subs.add_parser('start')
    start.add_argument('--skill', choices=['buildflow'], required=True)
    start.add_argument('--goal', required=True)
    start.add_argument('--mode', choices=flow.MODES, default='standard')
    start.add_argument('--category', choices=flow.CATEGORIES, default='site')
    start.add_argument('--previous')
    start.add_argument('--product', choices=PRODUCTS, default='c')
    for name in ('status', 'resume', 'sync', 'ask', 'answer', 'submit', 'review', 'approve', 'reject', 'revise', 'add', 'check',
                 'fail', 'retry', 'repair', 'pause', 'authorize', 'skip', 'usage', 'assess', 'meter', 'bind-site', 'flush-site'):
        cmd = subs.add_parser(name)
        cmd.add_argument('run')
        if name == 'review':
            cmd.add_argument('--response', required=True)
        if name == 'ask':
            cmd.add_argument('--question', required=True)
        if name in ('approve', 'reject', 'revise', 'add', 'answer', 'authorize', 'skip'):
            cmd.add_argument('--decision', required=True)
        if name == 'answer':
            cmd.add_argument('--number', type=int, required=True)
        if name == 'authorize':
            cmd.add_argument('--audience', choices=['private'], required=True)
        if name == 'submit':
            for field in ('file', 'review', 'revision', 'html', 'preview', 'knowledge', 'receipt', 'package'):
                cmd.add_argument('--' + field)
            cmd.add_argument('--changed', action='append')
        if name == 'check':
            cmd.add_argument('kind', choices=('red', 'green', 'build', 'retest', 'integration', 'test', 'regression'))
            cmd.add_argument('--artifact')
            cmd.add_argument('--scope')
            cmd.add_argument('--target', action='append')
            cmd.add_argument('--timeout', type=int, default=300)
        if name in ('pause', 'fail'):
            cmd.add_argument('--reason', choices=FAIL_REASONS, required=True)
        if name in ('usage','meter'):
            cmd.add_argument('--turn', required=True)
    split = argv.index('--') if '--' in argv else len(argv)
    args = vars(p.parse_args(argv[:split]))
    root = args.pop('root').resolve(strict=True)
    action = args.pop('action')
    if action == 'check':
        args['argv'] = argv[split + 1:]
    elif split != len(argv):
        p.error('Unexpected test command')
    if action == 'assess':args['data']=json.load(sys.stdin)
    if action == 'usage':
        raw = json.load(sys.stdin)
        require(isinstance(raw, dict) and raw.get('type') == 'turn.completed'
                and isinstance(raw.get('usage'), dict), 'Expected one turn.completed event')
        args['usage'] = raw['usage']
    client = flow.runtime(root, project=args.pop('project'))
    try:
        if action in ('bind-site','flush-site'):
            run=args['run']
            if action=='bind-site':client.bind_site(run)
            client.flush(run)
            status=client.delivery(run)
            print(json.dumps(status))
            return 0 if status['site']=='delivered' else 1
        if action=='meter':
            from operations import meter
            print(json.dumps({'tokens':meter(client,args['run'],args['turn'],sys.stdin)}))
            return 0
        engine = Engine(root, client)
        result = engine.start(**args) if action == 'start' else engine.act(args.pop('run'), action, **args)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 1 if action in ('check', 'review') and result['state'] == 'failed' else 0
    finally:
        client.db.close()


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        print(str(error) if isinstance(error, ValueError) else type(error).__name__, file=sys.stderr)
        sys.exit(2)
