"""All catalog, telemetry and evidence fixtures are synthetic and offline."""
from contextlib import redirect_stdout
import io
import json
import pathlib
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'client'))
from langfuse import OUTCOME, QUALITY, Service
from resources import STAGES, evaluate, resolve, reviewed_stage


class Catalog(Service):
    def __init__(self):
        self.saved = {}
        self.writes = []

    def call(self, path, obj=None, method=None):
        route = path.partition('?')[0]
        if obj is not None:
            self.writes.append(route)
            if route == 'skills':
                name = next(f['content'] for f in obj['files'] if f['path'] == 'SKILL.md').split('name: ')[1].splitlines()[0]
                obj = dict(obj, name=name, version=2)
            elif route == 'v2/prompts':
                name = obj['name']
                obj = dict(obj, version=7)
            else:
                name = 'item' + str(len(self.writes))
                obj = dict(obj, id=name)
            self.saved[route + '/' + name] = obj
            return obj
        if route in ('v2/evaluators', 'v2/evaluation-rules'):
            return {'data': [v for k, v in self.saved.items() if k.startswith(route + '/')]}
        return self.saved.get(route)


class Resources(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = pathlib.Path(tmp.name)
        self.remote = Catalog()
        with redirect_stdout(io.StringIO()):
            self.remote.catalog()

    def test_catalog_round_trip_and_rules(self):
        expected = ['skills'] * 20 + ['v2/prompts'] * 36 + ['v2/evaluators', 'v2/evaluation-rules'] * 19
        self.assertCountEqual(self.remote.writes, expected)
        with redirect_stdout(io.StringIO()):
            self.remote.catalog()
        self.assertCountEqual(self.remote.writes, expected)
        for i in range(len(STAGES)):
            pinned = resolve(self.base, 'one', i, self.remote)
            self.assertEqual(pinned['source'], 'langfuse')
            self.assertEqual(pinned['skill'], reviewed_stage(i)[1])
        rule = self.remote.find('evaluation-rules', 'BuildFlow stage outcome')
        rule['filter'] = []
        with self.assertRaises(RuntimeError):
            self.remote._rule(rule['name'], 'evaluator.ts', OUTCOME)
        self.assertCountEqual(self.remote.writes, expected)

    def test_pin_cache_and_untrusted_remote(self):
        result = resolve(self.base, 'one', 1, self.remote, 'privateGoal {{decisions}}', 'privateDecision')
        self.assertIn('privateGoal {{decisions}}', result['prompt'])
        self.assertNotIn('privateGoal', json.dumps(self.remote.saved))
        self.assertNotIn(b'privateGoal', (self.base / 'resources.sqlite').read_bytes())
        _, remote, prompt, rubric = self.remote.stage_resources(1)
        prompt.update(version=10)
        again = resolve(self.base, 'one', 1, self.remote)
        self.assertTrue(again['locked'])
        self.assertEqual(again['prompt_version'], 7)
        updated = resolve(self.base, 'two', 1, self.remote)
        self.assertEqual(updated['prompt_version'], 10)
        prompt.update(prompt='changed in cloud {{goal}}')
        edited = resolve(self.base, 'edited', 1, self.remote, 'goal')
        self.assertEqual(edited['prompt'],'changed in cloud goal')
        prompt.update(prompt='')
        cached = resolve(self.base, 'three', 1, self.remote)
        self.assertEqual(cached['source'], 'cache')
        self.assertNotIn('unreviewed', cached['prompt'])
        _, remote, prompt, _ = self.remote.stage_resources(2)
        remote['files'].append(dict(path='other', content='unreviewed'))
        self.assertEqual(resolve(self.base, 'one', 2, self.remote)['source'], 'local')
        offline = Mock()
        offline.stage_resources.side_effect = TimeoutError()
        self.assertEqual(resolve(self.base, 'four', 1, offline)['source'], 'cache')
        self.assertEqual(resolve(self.base, 'four', 3, offline)['source'], 'local')
        with self.assertRaises(ValueError):
            resolve(self.base, 'four', -1, offline)
        db = sqlite3.connect(self.base / 'resources.sqlite')
        with db:
            db.execute("UPDATE product_pins SET digest='tampered'")
        db.close()
        with self.assertRaises(ValueError):
            resolve(self.base, 'one', 1, self.remote)

    def test_redaction_observation_types_and_idempotency(self):
        service = Catalog()
        service.call = Mock(return_value={'partialSuccess': {'rejectedSpans': '0'}})
        data = dict(kind='stage', project='privateProject', sessionId='bf-'+'a'*32, stage=5, mode='standard', state='failed',
                    attempt=1, quality=75, checks=7, elapsedMs=113, tokens=123,
                    text='privateText', reasonCode='privateReason', url='privateURL')
        event = dict(skill='other', payload=data, run='1'*32, seq=1, occurred=5000)
        service.observe(event)
        service.call.assert_not_called()
        event.update(skill='buildflow')

        def send():
            service.observe(event)
            body = service.call.call_args.args[1]
            self.assertNotIn('private', json.dumps(body))
            return body['resourceSpans'][0]['scopeSpans'][0]['spans']

        stage, quality = send()
        self.assertEqual([stage, quality], send())
        self.assertEqual(stage['traceId'], quality['traceId'])
        self.assertNotEqual(stage['spanId'], quality['spanId'])
        self.assertEqual([stage['name'], quality['name']], [OUTCOME, QUALITY])
        self.assertIn('bfq:5:75:7', json.dumps(quality))
        self.assertEqual(int(stage['endTimeUnixNano']) - int(stage['startTimeUnixNano']), 113000000)
        data.update(state='waiting')
        self.assertEqual([s['name'] for s in send()], ['buildflow.stage.transition'])
        data.update(kind='usage')
        usage, = send()
        self.assertEqual(usage['name'], 'buildflow.stage.usage')
        self.assertIn('123', json.dumps(usage))
        self.assertNotIn('quality', json.dumps(usage))
        service.call.return_value = {'partialSuccess': {'rejectedSpans': 1}}
        with self.assertRaises(RuntimeError):
            send()

    def test_typescript_evaluator(self):
        program = """
        const esbuild = require('esbuild');
        const code = require('node:fs').readFileSync('client/quality.ts', 'utf8');
        const js = esbuild.transformSync(code, {loader:'ts'}).code;
        const evaluate = new Function(js + '\\nreturn evaluate;')();
        const values = ['bfq:8:100:15','bfq:5:75:7','bfq:6:100:3','bfq:1:25:-','invalid'].map(
          output => evaluate({observation:{output}}).scores.map(s => s.value));
        console.log(JSON.stringify(values));
        """
        output = subprocess.check_output(['node', '-e', program], cwd=ROOT, text=True)
        self.assertEqual(json.loads(output), [[100, True, True], [75, True, False],
                                             [50, False, False], [25, False, False], [False]])


class Evidence(unittest.TestCase):
    def test_all_nine_stages(self):
        doc = '已检查示例数据的离线导入步骤和筛选结果。'
        review = '实测回车键可打开详情，保存后数据一致。'
        good = [
            dict(goal='示例看板', environment={'python': '3.9'}),
            dict(approved=True, html=True, preview=True),
            dict(approved=True, html=True, preview=True, review=review),
            dict(text='## 需求映射\n按编号筛选当前收藏的图书\n## 存储\n每次保存写入本地数据库\n## 权限\n限定当前账户可见个人图书\n## 回退\n导入备份恢复旧数据表'),
            dict(text='## 成功\n导入测试集合后计数为一\n## 失败\n拒绝重复名称并提示重试\n## 越权\n他人看不到当前用户的收藏\n## 恢复\n重连之后可继续读取测试集合'),
            dict(red=1, green=0, changed=['example.txt'], review=review),
            dict(test=0, review=review, text='## 验证范围\n合成样本导入与重放检查\n## 验证结果\n数据一致性检查已经通过'),
            dict(audience='private', url='https://example.test/', deployment='d', approved=True,
                 authorized=True, verified=True),
            dict(knowledge=review, completed=[0, 1, 2, 5, 6, 7], skipped=[3, 4])]
        for i, sample in enumerate(good):
            with self.subTest(stage=i):
                result = evaluate(i, {'text': doc, **sample})
                self.assertEqual((result['score'], result['mask'], result['issues']), (100, 15, []))
                self.assertTrue(result['passed'])
                self.assertEqual(evaluate(i, {})['score'], 0)
        for i, changes in [(1, {'approved': 1}), (2, {'review': 'TODO write your review'}),
                           (3, {'text': good[3]['text'].replace('## 回退', '### 回退')}),
                           (4, {'text': good[4]['text'].replace('他人看不到当前用户的收藏', '导入测试集合后计数为一')}),
                           (5, {'green': False}), (6, {'test': 1}), (7, {'audience': 'public'}),
                           (7, {'url': 'http://example.test/'}), (8, {'skipped': [4, 5]}),
                           (8, {'text': '# 标题\n## 阶段记录\n' + doc})]:
            with self.subTest(stage=i, changes=changes):
                result = evaluate(i, {'text': doc, **good[i], **changes})
                self.assertEqual(result['score'], 50 if i == 4 else 75)  # Both duplicated sections fail.
                self.assertFalse(result['passed'])
