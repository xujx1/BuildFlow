"""Isolated end-to-end engine acceptance. No uploader, browsing, credentials or site operations."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

CLIENT = Path(__file__).resolve().parents[1] / 'client'
sys.path.insert(0, str(CLIENT))
from engine import Engine
from flow import Flow

REVIEW = '独立检查了边界条件与空输入，并核对了错误提示。'
VERIFIED = '在临时目录完成一轮合成输入验证。'
GOAL = '制作一个本机运行的加一工具'
DESIGN = '''## 需求映射
输入整数后显示自增一的结果。
## 存储
本机计算不保存用户输入记录。
## 权限
在个人项目内读写合成样本数据。
## 回退
删除本轮新文件即可回退到上一版。
'''
CASES = '''## 成功
分别为零和负数计算增量。
## 失败
字符串输入会触发类型异常。
## 越权
验证任务隔离与未经授权的写入。
## 恢复
上次程序异常退出后用正确输入重试。
'''
REPORT = '''## 验证范围
覆盖整数自增与输入校验结果。
## 验证结果
已验证零值和负数在本机自增的行为。
'''
BUILD = [sys.executable, '-B', '-c', "import py_compile; py_compile.compile('add.py', 'add.pyc', doraise=True)"]
SCOPE = '计数器接口对负数的增量计算'
TEST = [sys.executable, '-B', 'test_add.py']
INTEGRATION = [sys.executable, '-B', '-c',
               'import runpy,sys; assert runpy.run_path(sys.argv[1])["inc"](-2) == -1', 'add.pyc']
PAGE = '<!doctype html><html><title>计数器</title><body><h1>点击按钮加一</h1><button onclick="this.innerText=Number(this.innerText)+1">1</button></body></html>'
PATCH = 'def inc(x):\n    return x + 1\n'


class Acceptance(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.flow = Flow(self.root / '.local', 'test-run', None)
        self.addCleanup(self.flow.db.close)
        self.engine = Engine(self.root, self.flow)
        self.write('demo.html', PAGE)
        self.write('test_add.py', 'from add import inc\nraise SystemExit(0 if inc(0) == 1 else 1)\n')
        self.write('add.py', 'def inc(x):\n    return x\n')
        self.write('prd.md', '个人开发者点击计数按钮后，计数器的值增加一。')

    def write(self, name, body):
        (self.root / name).write_text(body)
        return name

    def reviewed_fixture(self, view, cli=False):
        # These isolated fixtures supply synthetic reviewer responses only for the test project.
        if view.get('state') != 'waiting' or view.get('reason') != 'review':
            return view
        packet = json.loads((self.root / view['review_request']['packet']).read_text())
        self.assertEqual(packet['run'], view['run'])
        self.assertEqual(packet['rubric'], view['rubric'])
        response = dict(review_id=packet['review_id'], reviewer='subagent-isolated-test',
                        checks=[dict(index=i, passed=True, evidence='合成规则验证样本第' + str(i) + '项')
                                for i in range(4)])
        self.write(packet['response'], json.dumps(response))
        if cli:
            return self.cli('review', view['run'], '--response', packet['response'])
        return self.engine.act(view['run'], 'review', response=packet['response'])

    def start(self, mode='standard'):
        view = self.reviewed_fixture(self.engine.start('buildflow', GOAL, mode))
        self.run_id = view['run']
        self.assertEqual(view['stage'], 1)
        self.assertEqual(view['history'][0]['state'], 'done')
        return view

    def act(self, action, **args):
        view = self.engine.act(self.run_id, action, **args)
        return self.reviewed_fixture(view) if action == 'submit' else view

    def events(self):
        return [json.loads(body)['payload'] for body, in self.flow.db.execute(
            'SELECT event FROM queue WHERE run=? ORDER BY seq', (self.run_id,))]

    def cli(self, *args):
        env = {k: os.environ[k] for k in ('PATH', 'HOME', 'TMPDIR', 'LANG') if k in os.environ}
        env.update(BF_TASK='test-run', BF_FOREGROUND='1')
        result = subprocess.run([sys.executable, '-B', str(CLIENT / 'engine.py'), '--root', str(self.root),
                                 *args], env=env, capture_output=True, text=True, timeout=50)
        self.assertEqual(result.returncode, 0, result.stderr)
        view = json.loads(result.stdout)
        return self.reviewed_fixture(view, cli=True) if args[0] in ('start', 'submit') else view

    def test_cli_standard_private_fixture(self):
        # CLI uses the real engine, local screenshot renderer and test processes.
        import specs
        if shutil.which('openspec'):
            specs.enable(self.root)
        start = self.cli('start', '--skill', 'buildflow', '--goal', GOAL)
        r = self.run_id = start['run']
        self.cli('ask', r, '--question', '是否支持负数？')
        self.cli('answer', r, '--number', '1', '--decision', '保留负数支持')
        v = self.cli('submit', r, '--file', 'prd.md', '--html', 'demo.html')
        self.assertEqual(v['state'], 'waiting')
        md, page, png = [self.root / p for p in v['documents']]
        self.assertIn('prototype.html', md.read_text())
        self.assertEqual(page.read_text(), PAGE)
        self.assertGreater(png.stat().st_size, 100)
        v = self.cli('approve', r, '--decision', '需求已通过')
        self.cli('submit', r, '--file', self.write(v['draft'], VERIFIED), '--review', REVIEW)
        self.cli('approve', r, '--decision', '原型已通过')
        self.cli('submit', r, '--file', self.write('design.md', DESIGN))
        self.cli('submit', r, '--file', self.write('cases.md', CASES))
        self.cli('check', r, 'red', '--target', 'add.py', '--', *TEST)
        self.write('add.py', PATCH)
        self.cli('check', r, 'green', '--', *TEST)
        self.cli('check', r, 'build', '--artifact', 'add.pyc', '--', *BUILD)
        check = self.cli('check', r, 'integration', '--scope', SCOPE, '--', *INTEGRATION)
        self.cli('submit', r, '--file', self.write('code.md', VERIFIED), '--changed', 'add.py', '--review', REVIEW)
        self.cli('check', r, 'test', '--', *INTEGRATION)
        v = self.cli('submit', r, '--file', self.write('report.md', REPORT), '--review', REVIEW)
        self.assertEqual((v['stage'], v['state']), (7, 'waiting'))
        with self.assertRaises(ValueError):
            self.act('submit', file='report.md')
        with self.assertRaises(ValueError):
            self.act('authorize', audience='public', decision='禁止扩大受众')
        release = self.cli('authorize', r, '--audience', 'private', '--decision', '隔离测试用的合成决定')
        self.assertEqual(release['receipt']['binding']['build'], check['preflight']['build_id'])
        receipt = release['receipt']['path']
        # Synthetic receipt exercises validation paths only. No site is published in this test.
        fake = dict(release['receipt']['binding'], audience='private', deployment='test-placeholder',
                    version='version-3', url='https://test.chatgpt.site',
                    status='succeeded', verified=False)
        with self.assertRaises(ValueError):
            self.act('submit', file='report.md', receipt=self.write(receipt, json.dumps(fake)))
        fake['verified'] = True
        self.cli('submit', r, '--file', self.write('release.md', '此为隔离测试构造的回执，未经实际部署。'),
                 '--receipt', self.write(receipt, json.dumps(fake)))
        knowledge = '边界输入需要覆盖负整数和零。'
        end = self.cli('submit', r, '--file', self.write('summary.md', VERIFIED), '--knowledge', knowledge)
        self.assertEqual(end['state'], 'completed')
        self.assertEqual(len(end['history']), 9)
        if shutil.which('openspec'):
            self.assertEqual(start['openspec']['status'], 'active')
            self.assertEqual(end['openspec']['status'], 'archived')
            self.assertEqual(specs.list_specs(self.root, 'b'), {})
            self.assertIn(knowledge, str(specs.list_specs(self.root, 'c')))
        self.assertEqual(self.act('resume')['state'], 'completed')
        with self.assertRaises(ValueError):
            self.act('retry')
        events = self.events()
        self.assertEqual([e['stage'] for e in events if e['state'] in ('done', 'completed')], list(range(9)))
        graded = [e for e in events if 'quality' in e]
        self.assertEqual(len(graded), 9)
        self.assertTrue(all(e['reviewerPassed'] and e['reviewerScore'] == 100 for e in graded))
        requested = [e['stage'] for e in events if e.get('reasonCode') == 'review']
        self.assertEqual(requested, list(range(9)))
        self.assertTrue(all(e['quality'] == 100 and e['checks'] == 15 for e in graded))
        for private in (GOAL, REVIEW, knowledge, fake['url'], 'add.py', '保留负数支持'):
            self.assertNotIn(private, json.dumps(events, ensure_ascii=False))
        with self.assertRaisesRegex(ValueError, 'different product'):
            self.engine.start('buildflow', GOAL, previous=r, product='b')
        self.assertEqual(self.engine.start('buildflow', GOAL, previous=r)['knowledge'], knowledge)
        self.assertEqual(self.engine.start('buildflow', GOAL)['previous'], r)
        self.assertIsNone(self.engine.start('buildflow', GOAL, product='b')['previous'])

    def test_scope_approvals_and_tamper(self):
        with self.assertRaises(ValueError):
            self.engine.start('other', GOAL)
        self.assertEqual(self.flow.db.execute('SELECT count(*) FROM sessions').fetchone()[0], 0)
        self.start()
        other = Flow(self.root / '.local', 'wrong-task', None)
        self.addCleanup(other.db.close)
        with self.assertRaises(ValueError):
            Engine(self.root, other).act(self.run_id, 'resume')
        self.act('ask', question='需要哪种数字格式？')
        self.act('ask', question='允许负数吗？')
        self.act('answer', number=1, decision='使用整数')
        self.assertEqual(self.act('resume')['state'], 'waiting')
        with self.assertRaises(ValueError):
            self.act('submit', file='prd.md', html='demo.html')
        self.act('answer', number=2, decision='是')
        with self.assertRaises(ValueError):
            self.act('approve', decision='没有候选稿')
        with self.assertRaises(ValueError):
            self.act('submit', file='prd.md')
        (self.root / 'alias.html').symlink_to(self.root / 'demo.html')
        with self.assertRaises(ValueError):
            self.act('submit', file='prd.md', html='alias.html')
        candidate = self.act('submit', file='prd.md', html='demo.html')
        self.write(candidate['documents'][1], PAGE + 'changed')
        with self.assertRaises(ValueError):
            self.act('approve', decision='批准原件')
        replacement = self.act('reject', decision='重新提交已核实的文件')
        self.assertEqual(replacement['attempt'], 2)
        self.assertEqual(replacement['history'][-2]['state'], 'failed')

    def code(self, mode='quick'):
        self.start(mode)
        self.act('submit', file='prd.md', html='demo.html')
        self.act('approve', decision='测试数据同意需求')
        self.act('submit', file=self.write('prototype.md', VERIFIED), review=REVIEW)
        view = self.act('approve', decision='测试数据同意原型')
        if mode == 'quick':
            self.assertEqual([h['stage'] for h in view['history'] if h['state'] == 'skipped'], [3, 4])
        else:
            with self.assertRaises(ValueError):
                self.act('submit', file='prd.md')
            self.act('submit', file=self.write('design.md', DESIGN))
            self.act('submit', file=self.write('cases.md', CASES))

    def unit_green(self):
        self.act('check', kind='red', target=['add.py'], argv=TEST)
        with self.assertRaises(ValueError):
            self.act('check', kind='green', argv=TEST)
        self.write('add.py', PATCH)
        with self.assertRaises(ValueError):
            self.act('check', kind='green', argv=INTEGRATION)
        self.act('check', kind='green', argv=TEST)

    def preflight(self):
        self.act('check', kind='build', argv=BUILD, artifact='add.pyc')
        return self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)

    def submit_code(self):
        return self.act('submit', file=self.write('code.md', VERIFIED), changed=['add.py'], review=REVIEW)

    def green(self):
        self.unit_green()
        self.preflight()
        self.submit_code()

    def test_preflight_required_and_pinned(self):
        self.code()
        self.unit_green()
        with self.assertRaisesRegex(ValueError, 'build'):
            self.submit_code()
        with self.assertRaises(ValueError):
            self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)
        with self.assertRaises(ValueError):
            self.act('check', kind='build', argv=TEST)
        self.act('check', kind='build', argv=BUILD, artifact='add.pyc')
        with self.assertRaisesRegex(ValueError, 'integration'):
            self.submit_code()
        for argv, scope in [(INTEGRATION, ''), (TEST, SCOPE), (BUILD, SCOPE)]:
            with self.assertRaises(ValueError):
                self.act('check', kind='integration', scope=scope, argv=argv)
        self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)
        self.write('add.pyc', 'another build')
        with self.assertRaisesRegex(ValueError, 'artifact'):
            self.submit_code()
        self.act('check', kind='build', argv=BUILD, artifact='add.pyc')
        with self.assertRaisesRegex(ValueError, 'integration'):
            self.submit_code()
        self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)
        v = self.submit_code()
        self.assertEqual(v['stage'], 6)
        self.assertEqual(v['handoff']['scope'], SCOPE)
        self.assertEqual(v['handoff']['integration'], 0)
        self.assertEqual(v['handoff']['build'], 0)
        self.assertEqual(len(v['handoff']['build_id']), 64)
        self.assertNotIn(SCOPE, str(self.events()))
        self.assertNotIn('py_compile', str(self.events()))
        with self.assertRaises(ValueError):
            self.act('submit', file=self.write('report.md', REPORT), review=REVIEW)

    def test_preflight_build_failure_and_retry(self):
        self.code()
        self.unit_green()
        v = self.act('check', kind='build', argv=[sys.executable, '-c', 'exit(2)'])
        self.assertEqual((v['state'], v['reason'], v['preflight']['build']), ('failed', 'build', 2))
        self.assertEqual(self.act('retry')['stage'], 5)
        self.preflight()
        self.assertEqual(self.submit_code()['stage'], 6)

    def test_preflight_stale_output_and_failed_integration(self):
        self.code()
        self.unit_green()
        self.write('add.pyc', 'old output')
        old = self.act('check', kind='build', argv=[sys.executable, '-c', 'pass'], artifact='add.pyc')
        self.assertEqual((old['state'], old['reason']), ('failed', 'build'))
        self.act('retry')
        self.act('check', kind='build', argv=BUILD, artifact='add.pyc')
        original = [sys.executable, '-B', 'export.py']
        self.write('export.py', 'from pathlib import Path\nassert Path("ready").is_file()\n')
        v = self.act('check', kind='integration', scope=SCOPE, argv=original)
        self.assertEqual((v['state'], v['reason']), ('failed', 'test'))
        self.assertEqual(self.act('retry')['original_case']['stage'], 5)
        self.act('check', kind='build', argv=BUILD, artifact='add.pyc')
        self.write('export.py', 'pass')
        with self.assertRaisesRegex(ValueError, 'original'):
            self.act('check', kind='retest', argv=original)
        self.write('ready', 'ok')
        self.write('export.py', 'from pathlib import Path\nassert Path("ready").is_file()\n')
        self.act('check', kind='retest', argv=original)
        self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)
        self.assertEqual(self.submit_code()['stage'], 6)

    def test_original_integration_retest_cannot_be_substituted(self):
        self.code()
        self.green()
        original = [sys.executable, '-B', 'boundary.py', 'add.pyc']
        self.write('boundary.py', 'import sys,runpy\nassert runpy.run_path(sys.argv[1])["inc"](0.9) == 1\n')
        self.assertEqual(self.act('check', kind='test', argv=original)['state'], 'failed')
        self.act('repair')
        unit = [sys.executable, '-B', '-c', 'from add import inc; assert inc(0.9) == 1']
        self.act('check', kind='red', target=['add.py'], argv=unit)
        self.write('add.py', 'def inc(x):\n    return int(x) + 1\n')
        self.act('check', kind='green', argv=unit)
        self.act('check', kind='build', argv=BUILD, artifact='add.pyc')
        with self.assertRaisesRegex(ValueError, 'retest'):
            self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)
        with self.assertRaisesRegex(ValueError, 'original'):
            self.act('check', kind='retest', argv=INTEGRATION)
        self.act('check', kind='retest', argv=original)
        self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)
        self.assertEqual(self.submit_code()['handoff']['retest'], 0)


    def test_rejected_delivery_cannot_be_archived(self):
        self.code()
        self.green()
        self.act('check', kind='test', argv=INTEGRATION)
        self.act('submit', file=self.write('report.md', REPORT), review=REVIEW)
        self.act('skip', decision='本地交付验证')
        self.act('assess', data=dict(metric='signoff',ref='rejection',score=40,accepted=False))
        with self.assertRaisesRegex(ValueError, 'rejected'):
            self.act('submit', file='report.md', knowledge=VERIFIED)
        self.assertNotEqual(self.act('status')['state'], 'completed')

    def test_delivery_closure(self):
        import zipfile, inspect
        self.assertIn('package',inspect.signature(self.engine._submit).parameters)
        self.code()
        self.green()
        self.act('check', kind='test', argv=INTEGRATION)
        with zipfile.ZipFile(self.root/'release.zip','w') as z:
            z.write(self.root/'add.py','add.py')
        report = self.write('report.md', REPORT)
        self.act('submit', file=report, review=REVIEW, package='release.zip')
        self.act('skip', decision='只需本地验证，保密的解释')
        events = self.events()
        self.assertNotIn('保密的解释', str(events))
        self.assertEqual(next(e for e in events if e['stage']==7 and e.get('state')=='skipped')['skipReason'],'local')
        grade = next(e for e in events if e['stage']==6 and e.get('state')=='done')
        self.assertEqual(len(grade['packageDigest']),64)
        self.assertEqual(grade['resourceSource'],'local')
        self.assertEqual(len(grade['criteria']),4)

    def test_host_meter_source(self):
        from operations import meter
        self.start()
        last=dict(inputTokens=100,outputTokens=20,cachedInputTokens=40,reasoningOutputTokens=8)
        def sample(thread):
            return json.dumps(dict(method='thread/tokenUsage/updated',params=dict(
                threadId=thread,turnId='t',tokenUsage=dict(last=last,total=last))))
        meter(self.flow,self.run_id,'t',[sample('other'),sample('test-run'),sample('test-run')])
        rows=[e for e in self.events() if e['kind']=='usage']
        self.assertEqual([r['tokens'] for r in rows],[120])
        self.assertEqual(rows[0].get('usageSource'),'host')

    def test_cost_rate_card(self):
        self.start()
        rate=dict(model='sample',source='provider',input=1000000,output=2000000,cached=500000)
        usage=dict(input_tokens=100,output_tokens=20,cached_input_tokens=40,model='sample',rates=rate)
        self.flow.observe_usage(self.run_id,usage,'a')
        self.flow.observe_usage(self.run_id,dict(usage,model='another'),'b')
        self.flow.observe_usage(self.run_id,dict(usage,cost_micros=0),'c')
        rows=[e for e in self.events() if e['kind']=='usage']
        self.assertEqual([r.get('estimateMicros') for r in rows],[120,None,None])
        self.assertEqual(rows[-1]['costMicros'],0)
        self.assertNotIn('model',str(rows))

    def test_quick_repair_pause_and_failed_upload(self):
        self.code()
        self.assertEqual(self.act('pause', reason='interrupted')['state'], 'waiting')
        self.assertEqual(self.act('resume')['state'], 'running')
        with self.assertRaises(ValueError):
            self.act('submit', file='prd.md', review=REVIEW, changed=['add.py'])
        self.assertEqual(self.act('check', kind='red', target=['add.py'], argv=['./missing'])['state'], 'failed')
        self.assertEqual(self.act('retry')['attempt'], 2)
        self.green()
        original = [sys.executable, '-B', '-c', 'from add import inc; assert inc(1.8) == 2']
        self.assertEqual(self.act('check', kind='test', argv=original)['state'], 'failed')
        self.assertEqual(self.act('repair')['attempt'], 3)
        self.act('check', kind='red', target=['add.py'], argv=original)
        self.write('add.py', 'def inc(x):\n    return int(x) + 1\n')
        self.act('check', kind='green', argv=original)
        self.act('check', kind='build', argv=BUILD, artifact='add.pyc')
        self.act('check', kind='retest', argv=original)
        self.act('check', kind='integration', scope=SCOPE, argv=INTEGRATION)
        self.submit_code()
        self.act('check', kind='test', argv=INTEGRATION)
        self.act('submit', file=self.write('report.md', REPORT), review=REVIEW)
        self.act('skip', decision='只需本地验证')
        with patch('artifacts.archive_stage', side_effect=OSError()):
            end = self.act('submit', file='report.md', knowledge=VERIFIED)
        self.assertEqual(end['state'], 'completed')
        self.assertEqual(end['history'][-1]['sync'], 'failed')
        with patch('artifacts.archive_stage', return_value={'status': 'verified'}) as retry:
            self.assertEqual(self.act('sync')['history'][-1]['sync'], 'verified')
            retry.assert_called_once()
        self.assertEqual(self.events()[-1]['state'], 'completed')

    def test_professional_and_usage(self):
        self.code('professional')
        self.green()
        self.act('check', kind='test', argv=INTEGRATION)
        with self.assertRaises(ValueError):
            self.act('submit', file=self.write('report.md', REPORT), review=REVIEW)
        with self.assertRaises(ValueError):
            self.act('check', kind='regression', argv=INTEGRATION)
        self.act('check', kind='regression', argv=TEST)
        for _ in range(2):
            self.act('usage', usage=dict(input_tokens=100, output_tokens=30), turn='turn-example')
        self.act('submit', file='report.md', review=REVIEW)
        self.assertEqual(self.events()[-1]['tokens'], 130)
        self.write('add.py', PATCH + '# untested edit')
        with self.assertRaises(ValueError):
            self.act('authorize', audience='private', decision='确认')
        self.assertEqual(self.act('repair')['stage'], 5)

    def test_crash_recovery_before_and_after_append(self):
        self.start()
        with patch.object(self.flow, 'stage', side_effect=OSError()):
            with self.assertRaises(OSError):
                self.act('ask', question='整数还是浮点？')
        self.assertTrue(self.act('status')['pending_event'])
        self.assertEqual(self.act('resume')['state'], 'waiting')
        real = self.flow.stage

        def crash(*args, **kwargs):
            real(*args, **kwargs)
            raise OSError()

        with patch.object(self.flow, 'stage', side_effect=crash):
            with self.assertRaises(OSError):
                self.act('answer', number=1, decision='整数')
        before = self.events()
        with self.flow.db:
            self.flow.db.execute('UPDATE sessions SET expires=0')
        self.assertEqual(self.act('resume')['state'], 'running')
        self.assertEqual(self.events(), before)

    def test_archive_real_registration_retry_after_close(self):
        config = dict(items={}, folder='test', automatic=dict(root=str(self.root), project='BuildFlow',
                                                              run='*', folder='test'))
        self.write('.local/approved.json', json.dumps(config))
        verified = dict(status='verified', url='https://my.feishu.cn/docx/abcdefghijklmnopqrst')

        def publish(key, root):
            self.assertEqual(root, self.root)
            if '.review.' in key:
                raise OSError('Synthetic network failure')
            return verified

        with patch('artifacts.publish', side_effect=publish) as remote:
            self.code()
            self.green()
            self.act('check', kind='test', argv=INTEGRATION)
            self.act('submit', file=self.write('report.md', REPORT), review=REVIEW)
            self.act('skip', decision='本机交付')
            end = self.act('submit', file='report.md', knowledge=VERIFIED)
            self.assertEqual(end['state'], 'completed')
            self.assertEqual(remote.call_count, 6)
            self.assertEqual([s.get('sync') for s in end['history']],
                             ['verified'] * 3 + [None, None, 'verified', 'verified', None, 'failed'])
        with patch('artifacts.publish', return_value=verified) as retry:
            self.assertEqual(self.act('sync')['history'][-1]['sync'], 'verified')
            self.act('sync')
            retry.assert_called_once()
        self.assertEqual(self.events()[-1]['sync'], 'verified')
        self.assertEqual(self.events()[-1]['doc'], 'review')
        self.assertEqual([e['state'] for e in self.events() if e['kind'] == 'stage'][-1], 'completed')

    def test_red_cannot_be_swapped_for_a_vacuous_green(self):
        self.code()
        self.act('check', kind='red', target=['add.py'], argv=TEST)
        self.write('add.py', PATCH)
        self.write('test_add.py', 'raise SystemExit(0)\n')
        with self.assertRaisesRegex(ValueError, 'Red test file changed'):
            self.act('check', kind='green', argv=TEST)

    def test_revision_from_release_starts_fresh_without_reusing_approvals(self):
        self.code()
        receipt = self.release()
        original = self.engine.step.copy()
        change = '追加需求，支持自定义增量并显示计算记录'
        fresh = self.cli('revise', self.run_id, '--decision', change)
        self.assertEqual((fresh['stage'], fresh['attempt'], fresh['state']), (1, 2, 'running'))
        self.assertIn(change, fresh['prompt'])
        self.assertNotIn(original['decision'], fresh['prompt'])
        self.assertNotIn(change, json.dumps(self.events(), ensure_ascii=False))
        self.assertEqual(self.events()[-2]['state'], 'superseded')
        self.assertEqual(self.events()[-2]['reasonCode'], 'revision')
        self.assertEqual(self.act('resume')['attempt'], 2)
        self.assertEqual(self.engine.data['steps'][-2]['decision'], original['decision'])
        with self.assertRaises(ValueError):
            self.act('authorize', audience='private', decision='尚未重新确认')
        with self.assertRaises(ValueError):
            self.act('approve', decision='不能沿用旧版本')
        gate = self.act('submit', file='prd.md', html='demo.html')
        self.assertEqual(gate['reason'], 'approval')
        for event in self.events()[-3:]:
            self.assertEqual((event['fromStage'], event['fromAttempt'], event['changeCode']), (7, 1, 'revision'))
        self.act('approve', decision='确认新版需求')
        self.assertEqual(self.act('submit', file='prd.md', review=REVIEW)['reason'], 'approval')
        self.assertEqual(self.act('approve', decision='确认新版原型')['stage'], 5)
        with self.assertRaises(ValueError):
            self.act('submit', file='prd.md', review=REVIEW, changed=['add.py'])
        self.write('add.py', 'def inc(x):\n    return x\n')
        self.green()
        self.act('check', kind='test', argv=INTEGRATION)
        release = self.act('submit', file='report.md', review=REVIEW)
        self.assertEqual((release['stage'], release['attempt'], release['reason']), (7, 2, 'approval'))
        self.assertNotIn(original['decision'], release['prompt'])
        self.assertNotEqual(release['receipt']['path'], receipt['path'])
        with self.assertRaises(ValueError):
            self.act('submit', file='report.md', receipt=receipt['path'])

    def test_revision_keeps_failed_attempt_and_questions(self):
        self.start()
        self.act('ask', question='自定义增量允许负数吗？')
        self.act('answer', number=1, decision='允许负数')
        self.act('ask', question='支持小数吗？')
        failure = self.act('fail', reason='dependency')
        before = self.events()
        for action, fields in [('revise', dict(decision=' ')), ('fail', dict(reason='revision'))]:
            with self.assertRaises(ValueError):
                self.act(action, **fields)
        fresh = self.act('revise', decision='提供输入校验提示')
        self.assertEqual(self.events()[:-1], before)
        self.assertEqual(fresh['history'][-2], failure['history'][-1])
        self.assertEqual(fresh['questions'], failure['questions'])
        self.assertEqual((fresh['attempt'], fresh['reason']), (2, 'requirements'))
        self.assertEqual(self.events()[-1]['changeCode'], 'revision')
        self.assertEqual(self.act('answer', number=2, decision='仅允许整数')['state'], 'running')
        with self.assertRaises(ValueError):
            self.act('fail', reason='revision')

    def test_revision_resumes_once_after_interruption(self):
        self.start()
        gate = self.act('submit', file='prd.md', html='demo.html')
        with patch.object(self.flow, 'stage', side_effect=OSError()):
            with self.assertRaises(OSError):
                self.act('revise', decision='支持撤销最近一次操作')
        fresh = self.act('resume')
        self.assertEqual((fresh['stage'], fresh['attempt']), (1, 2))
        self.assertIn('支持撤销最近一次操作', fresh['prompt'])
        self.assertEqual(self.events()[-2]['reviewerScore'], gate['independent_review']['score'])
        self.assertNotIn('reviewerScore', self.events()[-1])
        self.assertEqual(self.act('resume')['attempt'], 2)
        self.assertEqual(sum(e['state'] == 'superseded' for e in self.events()), 1)

    def test_unanswered_items_survive_retry(self):
        self.start()
        self.act('ask', question='是否允许负数？')
        self.act('fail', reason='requirements')
        for action, kwargs in [('answer', {'number': 1, 'decision': '是'}), ('ask', {'question': '替代问题'})]:
            with self.assertRaises(ValueError):
                self.act(action, **kwargs)
        retry = self.act('retry')
        self.assertEqual((retry['state'], retry['attempt']), ('waiting', 2))
        self.assertEqual(self.act('answer', number=1, decision='是')['state'], 'running')

    def test_product_scoped_remote_pins_offline_and_migration(self):
        import resources
        import rubrics
        calls = []

        def catalog(stage, product):
            calls.append((stage, product))
            root = resources.root_files(product)
            name, skill, prompt = resources.reviewed_stage(stage, product)
            rubric = rubrics.backup(stage, product)
            if stage == 1:
                rubric['weights'] = [10, 20, 30, 40]
                rubric['threshold'] = 100
                rubric['criteria'][0]['keywords'] = ['合成企业']
            return (
                dict(name=resources.root_name(product), version=9,
                     files=[dict(path=k, content=v) for k, v in root.items()]),
                dict(name=name, version=10, files=[dict(path='SKILL.md', content=skill)]),
                dict(name=name, type='text', version=11, prompt=prompt + '合成团队测试'),
                dict(name=rubrics.rubric_name(stage, product), type='text', version=12, prompt=json.dumps(rubric)),
            )

        with self.assertRaises(ValueError):
            self.engine.start('buildflow', GOAL, product='other')
        self.flow.service = SimpleNamespace(namespace='test-account', stage_resources=catalog)
        b = self.reviewed_fixture(self.engine.start('buildflow', '合成组织计数板', product='b'))
        self.run_id = b['run']
        self.assertEqual(calls, [(0, 'b'), (1, 'b')])
        self.assertIn('合成团队测试', b['prompt'])
        self.assertIn('name: buildflow-b', b['root_skill'])
        self.assertEqual((b['root_version'], b['skill_version'], b['prompt_version'], b['rubric_version']),
                         (9, 10, 11, 12))
        self.assertEqual(b['rubric']['product'], 'b')
        self.assertEqual(b['product'], 'b')
        self.assertTrue(all(event['product'] == 'b' for event in self.events()))
        self.assertNotIn('合成企业', json.dumps(self.events(), ensure_ascii=False))
        self.assertNotIn('合成团队测试', json.dumps(self.events(), ensure_ascii=False))
        # Read-only status and attempts after disconnect must require the exact same pin.
        self.flow.service = None
        self.assertEqual(self.act('status')['digest'], b['digest'])
        self.assertEqual(self.act('resume')['digest'], b['digest'])
        self.act('fail', reason='dependency')
        self.assertEqual(self.events()[-1]['weights'], [10, 20, 30, 40])
        self.assertEqual(self.events()[-1]['rootVersion'], 9)
        self.assertEqual(self.events()[-1]['rubricVersion'], 12)
        self.assertEqual(self.act('retry')['digest'], b['digest'])
        with self.assertRaisesRegex(ValueError, '关键词'):
            self.act('submit', file='prd.md', html='demo.html')
        self.assertEqual(self.act('status')['state'], 'running')
        self.write('prd.md', '合成企业的经办人点击按钮，计数值增加一。')
        self.assertEqual(self.act('submit', file='prd.md', html='demo.html')['state'], 'waiting')
        self.assertNotIn('quality', self.events()[-1])
        self.flow.service = SimpleNamespace(namespace='different-account', stage_resources=catalog)
        self.assertIn('resource_error', self.act('status'))
        with self.assertRaises(ValueError):
            self.act('ask', question='该问题不可写入其他项目。')
        self.assertEqual(calls, [(0, 'b'), (1, 'b')])
        self.flow.service = None
        c = self.reviewed_fixture(self.engine.start('buildflow', GOAL))
        self.run_id = c['run']
        self.assertEqual(c['product'], 'c')
        self.assertNotEqual(b['digest'], c['digest'])
        self.assertNotIn('合成团队测试', c['prompt'])
        # Simulate an existing run created by the pre-product engine.
        state = self.root / '.local/buildflow' / self.run_id / 'state.json'
        data = json.loads(state.read_text())
        data.pop('product')
        for s in data['steps']:
            s['resource'] = dict(digest='legacy')
        state.write_text(json.dumps(data))
        legacy = state.read_bytes()
        with patch('engine.resolve', side_effect=AssertionError('status must never create a legacy pin')):
            self.assertIn('resource_error', self.act('status'))
        self.assertEqual(state.read_bytes(), legacy)
        self.assertEqual(self.act('resume')['product'], 'c')
        self.assertEqual(json.loads(state.read_text())['product'], 'c')
        self.assertEqual(self.cli('start', '--skill', 'buildflow', '--goal', GOAL, '--product', 'b')['product'], 'b')

    def test_openspec_checkpoint_never_on_status(self):
        calls = []

        def sync(root, data, session_id):
            self.assertEqual(root, self.root)
            self.assertEqual(session_id, self.flow.session_id)
            calls.append((data['product'], data['steps'][-1]['state']))
            return dict(status='test', checkpoint=len(calls))

        with patch.dict(sys.modules, specs=SimpleNamespace(sync=sync)):
            view = self.start()
            self.assertEqual(view['openspec']['checkpoint'], 2)
            self.assertEqual(self.act('status')['openspec'], view['openspec'])
            self.assertEqual(len(calls), 2)
            self.act('ask', question='支持零吗？')
            self.act('resume')
            self.assertEqual(self.act('sync')['openspec']['checkpoint'], 5)
            self.assertEqual(calls, [('c', 'waiting'), ('c', 'running')] + [('c', 'waiting')] * 3)

    def test_normalized_scripts_must_be_disjoint_and_unchanged(self):
        self.code()
        (self.root / 'sub').mkdir()
        for filename in ('test_add.py', './test_add.py', 'sub/../test_add.py',
                         str(self.root / 'test_add.py'), '--script=' + str(self.root / 'test_add.py')):
            with self.assertRaisesRegex(ValueError, 'cannot also be'):
                self.act('check', kind='red', target=['test_add.py'], argv=[sys.executable, filename])
        command = [sys.executable, '-B', str(self.root / 'sub/../test_add.py')]
        self.act('check', kind='red', target=['add.py'], argv=command)
        self.write('add.py', PATCH)
        self.write('test_add.py', 'raise SystemExit(0)\n')
        with self.assertRaisesRegex(ValueError, 'Red test file changed'):
            self.act('check', kind='green', argv=command)

    def release(self):
        self.green()
        self.act('check', kind='test', argv=INTEGRATION)
        self.act('submit', file=self.write('report.md', REPORT), review=REVIEW)
        self.write('add.py', PATCH + '# not tested')
        with self.assertRaisesRegex(ValueError, 'Implementation changed'):
            self.act('skip', decision='本机交付')
        self.write('add.py', PATCH)
        return self.act('authorize', audience='private', decision='模拟测试授权')['receipt']

    def test_release_bound_to_attempt_version_and_final_implementation(self):
        self.code()
        spec = self.release()
        sample = dict(spec['binding'], audience='private', deployment='sample-1', version=3,
                      url='https://test.chatgpt.site', status='succeeded', verified=True)

        def submit(path, **overrides):
            return self.act('submit', file='report.md', receipt=self.write(path, json.dumps(dict(sample, **overrides))))

        with self.assertRaisesRegex(ValueError, 'receipt.json'):
            submit('receipt.json')
        for changed in [dict(run='a' * 32), dict(attempt=2), dict(build='other'), dict(version=None),
                        dict(version=True), dict(version='')]:
            with self.assertRaises(ValueError):
                submit(spec['path'], **changed)
        self.write(spec['path'], json.dumps(sample))
        with self.assertRaises(ValueError):
            self.act('revise', decision='已有部署回执')
        self.assertEqual(submit(spec['path'])['stage'], 8)
        with self.assertRaises(ValueError):
            self.act('revise', decision='已进入归档')

        # Drift after a genuine state transition blocks completion. Repair must rerun 5, 6 and 7.
        self.write('add.py', 'def inc(x):\n    return x\n')
        with self.assertRaisesRegex(ValueError, 'Implementation changed'):
            self.act('submit', file='report.md', knowledge=VERIFIED)
        self.assertEqual(self.act('repair')['stage'], 5)
        with self.assertRaises(ValueError):
            self.act('revise', decision='已经发布后修复')
        retry = self.release()
        self.assertEqual(retry['binding']['attempt'], 2)
        with self.assertRaisesRegex(ValueError, 'receipt.json'):
            submit(spec['path'])
        with self.assertRaisesRegex(ValueError, 'release attempt'):
            submit(retry['path'])
        for changed in [dict(version=4), dict(deployment='sample-2', version='003', url=sample['url'] + '/')]:
            with self.assertRaisesRegex(ValueError, 'already claimed'):
                submit(retry['path'], **retry['binding'], **changed)
        self.assertEqual(submit(retry['path'], **retry['binding'], deployment='sample-2', version='4')['stage'], 8)
        self.assertEqual(self.act('submit', file='report.md', knowledge=VERIFIED)['state'], 'completed')

        # Even with the new run's binding a previous deployment cannot be reused.
        self.write('add.py', 'def inc(x):\n    return x\n')
        self.code()
        new = self.release()
        with self.assertRaisesRegex(ValueError, 'already claimed'):
            submit(new['path'], **new['binding'])
