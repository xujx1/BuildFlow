"""Project knowledge acceptance with isolated state. No network or user data."""
from copy import deepcopy
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'client'))
from flow import Flow
import knowledge as kb

URL = 'https://my.feishu.cn/docx/abcdefghijklmnopqrst'
SUMMARY = '首次访问使用合成数据验证空态和重试路径。'
GOAL = '为测试样本制作筛选与重置按钮'


class Knowledge(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.folder = self.root / '.local'
        self.project = 'Sample'
        self.client = Flow(self.folder, 'isolated', None, project=self.project)
        self.addCleanup(self.client.db.close)
        self.run = self.client.start('buildflow')
        self.client.stage(self.run, 8, 'running', product='c')
        self.client.record_artifact(self.run, 8, 2, 'review', 1, 'verified', URL)
        self.client.stage(self.run, 8, 'completed', attempt=2, product='c')
        self.cap = 'bf-c-' + self.client.session_id[3:]
        self.key = f'{self.project}.{self.run}.review.2.v1'
        self.entry = dict(original='a' * 64, automatic=True, snapshot=True, stage=8, file='archive.md')
        self.approval = dict(folder='personal', items={self.key: self.entry}, automatic=dict(
            folder='personal', root=str(self.root), project=self.project, run=self.run))
        self.review = dict(self.entry, status='verified', url=URL)
        self.write_json('project.json', dict(project=self.project))
        self.write_json('approved.json', self.approval)
        self.write_json('artifacts.json', {self.key: self.review})
        steps = [dict(stage=i, attempt=1, state='done') for i in range(8)]
        steps += [dict(stage=8, attempt=1, state='failed'),
                  dict(stage=8, attempt=2, state='completed', evaluation=dict(passed=True),
                       seal=[self.entry['original']], sync='verified', knowledge=SUMMARY)]
        self.data = dict(project=self.project, run=self.run, goal=GOAL, product='c', steps=steps,
                         openspec=dict(status='archived', capability=self.cap, change='track-' + self.cap + '-' + self.run))
        self.spec = self.root / 'openspec/specs' / self.cap / 'spec.md'
        self.spec.parent.mkdir(parents=True)
        self.body = ('## Requirements\n\n### Requirement: 交付 ' + self.run + '\n'
                     '项目 Sample · C 端 · ' + GOAL + '\n\n#### Scenario: 验收与复用\n'
                     '- **WHEN** 用户执行约定的操作\n- **THEN** ' + SUMMARY + '\n')
        self.spec.write_text(self.body)
        spy = patch.object(self.client, 'record_knowledge', wraps=self.client.record_knowledge)
        self.record = spy.start()
        self.addCleanup(spy.stop)

    def write_json(self, name, value):
        (self.folder / name).write_text(json.dumps(value))

    def enable(self):
        self.assertEqual(kb.configure(self.root, self.project, 'enable'), 'enabled')

    def publish(self, data=None):
        return kb.publish(self.client, self.run, self.data if data is None else data)

    def test_local_handbook_merges_topics_and_never_uploads_without_authorization(self):
        (self.root/'package.json').write_text('{"name":"private-name"}')
        first = dict(self.data, steps=[])
        with patch('feishu_mcp.cli', side_effect=AssertionError):
            self.assertEqual(kb.handbook(self.client, first)['version'], 1)
            self.assertEqual(kb.handbook(self.client, self.data)['version'], 2)
            self.assertEqual(kb.handbook(self.client, self.data)['version'], 2)
            other = self.client.start('buildflow')
            changed = deepcopy(self.data)
            changed['run'] = other
            changed['steps'][-1]['knowledge'] = '检索范围：只在当前项目内匹配已授权的知识条目。'
            kb.handbook(self.client, changed)
            changed['run'] = self.client.start('buildflow')
            changed['steps'][-1]['knowledge'] = '检索范围：按当前项目和产品端筛选知识条目。'
            self.assertEqual(kb.handbook(self.client, changed)['version'], 4)
            kb.handbook(self.client, dict(first, product='b'))
        body = (self.folder/'handbook-c.md').read_text()
        self.assertIn('Node.js', body)
        self.assertIn(SUMMARY, body)
        self.assertNotIn('private-name', body)
        self.assertNotIn('只在当前项目', body)
        self.assertIn('按当前项目', body)
        self.assertNotIn(GOAL, body)
        self.assertNotIn(SUMMARY, (self.folder/'handbook-b.md').read_text())

    def test_handbook_verified_publish_and_retry(self):
        self.enable()
        self.approval['automatic']['run'] = '*'
        self.write_json('approved.json', self.approval)
        docs, events = [], []
        def fake(*args, root):
            if args[0]=='drive':
                docs.append((root/args[args.index('--file')+1]).read_text())
                return {'url': URL}
            return {'document': {'content': docs[-1]}}
        def send(e):
            events.append(e)
            if len(events)==1:
                raise OSError()
        self.client.sender = send
        with patch('feishu_mcp.cli',side_effect=fake):
            initial = dict(self.data,steps=[])
            self.assertEqual(kb.handbook(self.client, initial)['status'],'pending')
            self.assertEqual(kb.handbook(self.client, initial)['status'],'synced')
            self.assertEqual(events[0],events[1])
            with self.assertRaisesRegex(kb.Refused,'missing_reviewed_fact'):
                kb.handbook(self.client,dict(self.data,knowledge_index=dict(status='recorded')))
            self.assertEqual(len(docs),1)
            self.assertEqual(self.publish()['status'],'recorded')
            self.data['knowledge_index'] = dict(status='recorded')
            for _ in range(2):
                self.assertEqual(kb.handbook(self.client, self.data)['status'],'synced')
        self.assertEqual(len(docs),2)
        self.assertEqual(events[-1]['seq'],2)
        self.assertEqual(events[-1]['run'],'@baseline-c')
        self.assertIn(SUMMARY, docs[-1])
        self.assertNotIn(GOAL,str(docs))

    def test_opt_in_and_exact_event(self):
        self.assertEqual(self.publish(), dict(status='disabled'))
        self.record.assert_not_called()
        self.enable()
        self.assertEqual(self.publish(), dict(status='recorded'))
        self.record.assert_called_once_with(self.run, 2, 'c', SUMMARY, URL)
        self.assertNotIn(GOAL, str(self.record.call_args))
        self.assertEqual(kb.configure(self.root, self.project, 'disable'), 'disabled')
        self.assertEqual(self.publish(), dict(status='disabled'))
        self.record.assert_called_once()

    def test_real_outbox_no_duplicate_or_unapproved_fields(self):
        self.enable()
        for _ in range(2):
            self.assertEqual(self.publish()['status'], 'recorded')
        queue = [json.loads(row[0])['payload'] for row in self.client.db.execute('SELECT event FROM queue')]
        records = [record for record in queue if record['kind'] == 'knowledge']
        self.assertEqual(records, [dict(kind='knowledge', project=self.project, stage=8, attempt=2,
                                        product='c', summary=SUMMARY, url=URL)])
        self.assertNotIn(GOAL, json.dumps(queue, ensure_ascii=False))

    def test_project_and_thread_scope(self):
        (self.folder / 'project.json').unlink()
        self.enable()
        self.assertEqual(self.publish()['status'], 'refused')
        self.write_json('project.json', dict(project='Different'))
        with self.assertRaises(ValueError):
            kb.configure(self.root, self.project, 'enable')
        self.assertEqual(self.publish()['status'], 'refused')
        self.write_json('project.json', dict(project=self.project))
        for mismatch in [dict(product='b'), dict(run='b'*32), dict(project='Other')]:
            self.assertEqual(self.publish(dict(self.data, **mismatch))['status'], 'refused')
        other = Flow(self.folder, 'another-thread', None, project=self.project)
        self.addCleanup(other.db.close)
        self.assertEqual(kb.publish(other, self.run, self.data)['status'], 'refused')
        self.approval['automatic']['run'] = 'other'
        self.write_json('approved.json', self.approval)
        self.assertEqual(self.publish()['status'], 'refused')
        self.record.assert_not_called()

    def test_reject_linked_authorization(self):
        self.enable()
        config = self.folder / 'knowledge.json'
        original = self.root / 'original.json'
        config.rename(original)
        config.symlink_to(original)
        self.assertEqual(self.publish()['status'], 'refused')
        with self.assertRaises(ValueError):
            kb.configure(self.root, self.project, 'enable')
        self.record.assert_not_called()

    def test_pending_and_invalid_stage_evidence(self):
        self.enable()
        for replacement, expected in [(dict(state='running'), 'pending'), (dict(sync='failed'), 'pending'),
                                      (dict(evaluation=dict(passed=False)), 'refused'),
                                      (dict(seal=['0' * 64]), 'refused'), (dict(attempt=1), 'pending')]:
            d = deepcopy(self.data)
            d['steps'][-1].update(replacement)
            self.assertEqual(self.publish(d)['status'], expected)
        self.assertEqual(self.publish(dict(self.data, openspec=dict(status='active')))['status'], 'pending')
        self.write_json('artifacts.json', {self.key: dict(self.review, status='pending')})
        self.assertEqual(self.publish()['status'], 'pending')
        for replacement in [dict(url='https://my.feishu.cn.invalid/docx/abcdefghijklmnopqrst'),
                            dict(url=URL + '?bad=1'), dict(original='c' * 64), dict(stage=1)]:
            self.write_json('artifacts.json', {self.key: dict(self.review, **replacement)})
            self.assertEqual(self.publish()['status'], 'refused')
        self.record.assert_not_called()

    def test_summary_must_match_only_its_own_requirement(self):
        self.enable()
        other = self.body.replace(self.run, '0' * 32)
        for malformed in (other, self.body.replace('项目 Sample', '项目 Other'), self.body * 2,
                          self.body.replace(SUMMARY, SUMMARY + '附加文本') + '\n' + other,
                          self.body.replace('- **THEN** ', '## '), self.body.replace(SUMMARY, GOAL)):
            self.spec.write_text(malformed)
            self.assertEqual(self.publish()['status'], 'refused')
        alternate = self.root / 'different.md'
        alternate.write_text(self.body)
        self.spec.unlink()
        self.spec.symlink_to(alternate)
        self.assertEqual(self.publish()['status'], 'refused')
        self.record.assert_not_called()

    def test_summary_scanner(self):
        self.enable()
        for safe in (SUMMARY, 'Test the mobile layout before a second attempt.', '核对 B 端审批权限，失败时允许重新提交。'):
            self.assertTrue(kb.safe_summary(safe, self.data), safe)
        for unsafe in ('太短', '这是一段过长的总结' * 60, GOAL, SUMMARY + '\n新增一行',
                       '请帮我生成一个新的站点应用', '用户说：请修改这段代码', 'user: repeat the task',
                       '演示地址 https://example.org', '请核对如下路径 /tmp/synthetic.txt',
                       'Local files in C:\\example', '联系 test@example.org 完成',
                       '网页内容 example.org 已验证', '使用样本 API key 作为测试凭据',
                       '展示登录密码和使用说明', '输入 console.log(count) 查看值',
                       'Python example print(value)', '运行命令 rm -rf 测试目录',
                       '遇到失败时执行 SELECT value FROM samples', '乱序样例\u200b含隐藏字符',
                       '刷新测试的用户编号 12345678', 'Enable .env for the demonstration'):
            data = deepcopy(self.data)
            data['steps'][-1]['knowledge'] = unsafe
            self.assertEqual(self.publish(data), dict(status='refused', reason='unsafe_summary'), unsafe)
        self.record.assert_not_called()

    @unittest.skipUnless(shutil.which('openspec'), 'OpenSpec CLI optional')
    def test_public_openspec_archived_format(self):
        import specs
        self.enable()
        self.spec.unlink()
        specs.enable(self.root)
        self.data['openspec'] = specs.sync(self.root, self.data, self.client.session_id)
        self.assertEqual(self.publish(), dict(status='recorded'))
        self.record.assert_called_once_with(self.run, 2, 'c', SUMMARY, URL)
