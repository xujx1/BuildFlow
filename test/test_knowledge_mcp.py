"""Read-only knowledge search in synthetic, independently scoped BuildFlow projects."""
import json
import os
from pathlib import Path
import sys
import shutil
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'client'))
import feishu_mcp as mcp
from flow import Flow
import specs


class KnowledgeMcp(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name).resolve()
        self.state = self.root/'.local'
        self.client = Flow(self.state,'host-task',None,project='Example')
        self.addCleanup(self.client.db.close)
        self.cap = 'bf-b-'+'a'*32
        self.files = {self.cap:'# Synthetic specification\n'}
        mcp.save(self.state/'project.json',dict(project='Example'))
        mcp.save(self.state/'openspec.json',dict(root=str(self.root),version='synthetic'))
        self.active = self.client.start('buildflow')
        self.client.stage(self.active,1,'running',product='b')
        self.record(self.active,[dict(stage=1,state='running')])
        self.previous = self.archive('筛选结果应保留上次选择的月份。')
        self.env = patch.dict(os.environ,{'CODEX_THREAD_ID':'host-task'},clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        fake = patch.object(specs,'list_specs',return_value=self.files)
        self.listing = fake.start()
        self.addCleanup(fake.stop)
        remote = patch.object(mcp,'cli',side_effect=AssertionError('Unexpected remote access'))
        self.remote = remote.start()
        self.addCleanup(remote.stop)

    def tearDown(self):
        self.remote.assert_not_called()

    def record(self,run,steps,project='Example',product='b',status='archived'):
        folder = self.state/'buildflow'/run
        folder.mkdir(parents=True,exist_ok=True)
        mcp.save(folder/'state.json',dict(run=run,project=project,product=product,steps=steps,
                                        openspec=dict(status=status,capability=self.cap)))

    def archive(self,summary,passed=True,override=None,**scope):
        run = self.client.start('buildflow')
        self.client.stage(run,8,'completed',product='b')
        self.record(run,[dict(stage=8,state='completed',knowledge=summary,evaluation=dict(passed=passed))],**scope)
        self.files[self.cap] += (f'\n### Requirement: 交付 {run}\n'
            '项目 Example · B 端 · 不应展示的原始需求\n'
            '#### Scenario: 验收与复用\n- **WHEN** 原始讨论内容\n'
            f'- **THEN** {override or summary}\n')
        return run

    def call(self,*,project_id=None,run_id=None,**params):
        request = dict(id=1,method='tools/call',params={
            'name':'search_buildflow_knowledge','arguments':{'product':'b','query':'筛选',**params}})
        result = mcp.handle(request,self.root,project_id=project_id,run_id=run_id)['result']
        if result.get('isError'):
            return None
        return json.loads(result['content'][0]['text'])['results']

    def test_returns_matching_summaries_only(self):
        other = self.archive('筛选条件切换后保留年份。')
        self.archive('切换页面后恢复日期。')
        count = self.client.db.execute('SELECT count(*) FROM queue').fetchone()
        before = sorted((str(p),p.stat().st_size) for p in self.state.rglob('*') if p.is_file())
        results = self.call()
        self.listing.assert_called_once_with(self.root,'b',project='Example')
        self.assertEqual(results,[dict(run=self.previous,capability=self.cap,product='b',summary='筛选结果应保留上次选择的月份。'),
                                  dict(run=other,capability=self.cap,product='b',summary='筛选条件切换后保留年份。')])
        self.assertEqual(len(self.call(limit=1)),1)
        self.assertEqual(self.call(query='原始需求'),[])
        self.assertEqual(self.call(query='原始讨论'),[])
        self.assertEqual(self.client.db.execute('SELECT count(*) FROM queue').fetchone(),count)
        self.assertEqual(sorted((str(p),p.stat().st_size) for p in self.state.rglob('*') if p.is_file()),before)

    def test_private_or_unverified_records_are_omitted(self):
        for extra in ('https://example.invalid/x', '/tmp/synthetic', 'C:\\private\\test', '密码 1234',
                      'secret key', 'demo@example.invalid', 'phone 123456789', 'x'*260, '密钥信息'):
            self.archive('筛选 '+extra)
        self.archive('筛选文字与历史记录不同',override='筛选未审批的语句')
        self.archive('筛选属于另一工作区')
        head, _, tail = self.files[self.cap].rpartition('项目 Example')
        self.files[self.cap] = head+'项目 Other'+tail
        self.archive('筛选其他项目',project='Other')
        self.archive('筛选其他产品',product='c')
        self.archive('筛选尚在处理中',status='active')
        self.archive('筛选验收未通过',passed=False)
        self.files[self.cap] += f'### Requirement: 交付 {self.active}\n- **THEN** 筛选未归档记录\n'
        self.assertEqual([row['run'] for row in self.call()],[self.previous])

    def test_denies_invalid_query_and_wrong_scope_before_reading(self):
        for args in [dict(product='c'),dict(project_id='Other'),dict(run_id=self.previous),
                     dict(limit=True),dict(limit=0),dict(limit=11),dict(query=''),dict(query=' '*4),
                     dict(query='x'*65),dict(query='../private'),dict(path='arbitrary'),dict(product='both')]:
            self.assertIsNone(self.call(**args))
        with patch.dict(os.environ,{'CODEX_THREAD_ID':'different'}):
            self.assertIsNone(self.call())
        with patch.dict(os.environ,{'BF_TASK':'host-task'},clear=True):
            self.assertIsNone(self.call())
        mcp.save(self.state/'openspec.json',dict(root='wrong-root'))
        self.assertIsNone(self.call())
        (self.state/'openspec.json').unlink()
        self.assertIsNone(self.call())
        self.listing.assert_not_called()

    def test_project_binding_active_state_and_expiry(self):
        (self.state/'project.json').unlink()
        self.assertIsNone(self.call())
        self.assertIsNone(self.call(project_id='Example'))
        mcp.save(self.state/'project.json',dict(project='Other'))
        self.assertIsNone(self.call(project_id='Example'))
        mcp.save(self.state/'project.json',dict(project='Example'))
        with self.client.db:
            self.client.db.execute('UPDATE sessions SET expires=0 WHERE run=?',(self.active,))
        self.assertIsNone(self.call())
        self.client.renew(self.active)
        self.client.stage(self.active,8,'completed')
        self.assertIsNone(self.call())

    def test_discovery_never_reads_knowledge(self):
        with patch.dict(os.environ,{},clear=True):
            tools = mcp.handle({'id':1,'method':'tools/list'},self.root)['result']['tools']
        self.assertEqual([t['name'] for t in tools],['archive_stage_document','search_buildflow_knowledge'])
        self.assertTrue(tools[1]['annotations']['readOnlyHint'])
        self.assertNotIn(self.previous,json.dumps(tools))
        self.listing.assert_not_called()


@unittest.skipUnless(shutil.which('openspec'),'OpenSpec CLI optional')
class OpenSpecIntegration(unittest.TestCase):
    def test_private_archive_to_search(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            state = root/'.local'
            client = Flow(state,'synthetic-archive-thread',None,project='Example')
            self.addCleanup(client.db.close)
            specs.enable(root)
            mcp.save(state/'project.json',dict(project='Example'))
            history = client.start('buildflow')
            client.stage(history,8,'completed',product='c')
            note = '切换到上个月时保留当前的列表排序。'
            steps = [dict(stage=i,attempt=1,state='done') for i in range(8)]
            steps.append(dict(stage=8,attempt=1,state='completed',knowledge=note,evaluation={'passed':True}))
            data = dict(project='Example',product='c',run=history,goal='验证日历的月份导航',steps=steps)
            data['openspec'] = specs.sync(root,data,client.session_id)
            (state/'buildflow'/history).mkdir(parents=True)
            mcp.save(state/'buildflow'/history/'state.json',data)
            active = client.start('buildflow')
            client.stage(active,1,'running',product='c')
            (state/'buildflow'/active).mkdir()
            mcp.save(state/'buildflow'/active/'state.json', dict(
                project='Example',product='c',run=active,steps=[dict(stage=1,state='running')]))
            call = dict(id=1,method='tools/call',params=dict(name=mcp.KNOWLEDGE,arguments=dict(product='c',query='排序')))
            with patch.dict(os.environ,{'CODEX_THREAD_ID':'synthetic-archive-thread'},clear=True):
                result = mcp.handle(call,root)['result']
            self.assertFalse(result.get('isError'))
            self.assertEqual(json.loads(result['content'][0]['text'])['results'],[
                dict(run=history,product='c',summary=note,capability=data['openspec']['capability'])])
