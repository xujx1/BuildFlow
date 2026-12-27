"""Independent review gates with synthetic responses. No subagent or network is used by tests."""
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_engine as samples


class ReviewGate(unittest.TestCase):
    def setUp(self):
        self.fixture = samples.Acceptance()
        self.addCleanup(self.fixture.doCleanups)
        self.fixture.setUp()
        self.root = self.fixture.root
        self.engine = self.fixture.engine

    def start(self):
        view = self.engine.start('buildflow', samples.GOAL)
        self.run_id = self.fixture.run_id = view['run']
        return view

    def act(self, action, **kwargs):
        return self.engine.act(self.run_id, action, **kwargs)

    def response(self, view, fail=None, reviewer='synthetic-agent'):
        packet = json.loads((self.root / view['review_request']['packet']).read_text())
        self.assertEqual(packet['resource_digest'], view['digest'])
        self.assertEqual(packet['rubric'], view['rubric'])
        checks = [dict(index=i, passed=i != fail, evidence=f'本地合成证据条目第{i}项') for i in range(4)]
        response = dict(review_id=packet['review_id'], reviewer=reviewer, checks=checks)
        return self.fixture.write(packet['response'], json.dumps(response))

    def test_review_failure_waits_for_correction_and_rejects_replay(self):
        with patch('artifacts.archive_stage', return_value={'status': 'disabled'}) as upload:
            init = self.start()
            self.assertTrue(init['review_required'])
            self.assertEqual((init['stage'], init['state'], init['reason']), (0, 'waiting', 'review'))
            self.assertEqual(self.act('resume')['review_request'], init['review_request'])
            with self.assertRaises(ValueError):
                self.act('revise', decision='初始化尚未完成')
            with self.assertRaises(ValueError):
                self.act('approve', decision='不能代替独立评审')
            with self.assertRaises(ValueError):
                self.act('review', response=self.response(init, reviewer='self'))
            stale = self.response(init, fail=2)
            rejected = self.act('review', response=stale)
            self.assertEqual((rejected['state'], rejected['reason']), ('failed', 'review'))
            result = rejected['independent_review']
            self.assertEqual(result['issues'], ['本地合成证据条目第2项'])
            self.assertFalse(result['passed'])
            event = self.fixture.events()[-1]
            self.assertEqual((event['state'], event['reasonCode']), ('failed', 'review'))
            self.assertEqual(event['reviewerScore'], 100 - init['rubric']['weights'][2])
            self.assertFalse(event['reviewerPassed'])
            self.assertNotIn('本地合成证据', json.dumps(event, ensure_ascii=False))
            retry = self.act('retry')
            self.assertEqual((retry['stage'], retry['state'], retry['attempt']), (0, 'running', 2))
            fresh = self.act('submit', file=self.fixture.write(retry['draft'], '修订后的合成环境证据已核对。'))
            self.assertNotEqual(fresh['review_request']['review_id'], init['review_request']['review_id'])
            with self.assertRaises(ValueError):
                self.act('review', response=stale)
            upload.assert_not_called()
            approved = self.act('review', response=self.response(fresh))
            self.assertEqual(approved['stage'], 1)
            self.assertTrue(approved['history'][1]['independent_review']['passed'])
            upload.assert_called_once()

    def test_review_and_user_approval_are_distinct_and_sealed(self):
        init = self.start()
        self.act('review', response=self.response(init))
        with patch('artifacts.archive_stage', return_value={'status': 'disabled'}) as upload:
            for stage, args in [(1, dict(file='prd.md', html='demo.html')),
                                (2, dict(file='prd.md', review=samples.REVIEW))]:
                pending = self.act('submit', **args)
                self.assertEqual((pending['stage'], pending['reason']), (stage, 'review'))
                self.assertNotIn('reviewerScore', self.fixture.events()[-1])
                with self.assertRaises(ValueError):
                    self.act('approve', decision='不能越过评审')
                with self.assertRaises(ValueError):
                    self.act('submit', **args)
                response = self.response(pending)
                document = self.root / pending['documents'][0]
                original = document.read_bytes()
                document.write_text('被替换的材料不能通过原始评审。')
                with self.assertRaises(ValueError):
                    self.act('review', response=response)
                document.write_bytes(original)
                gate = self.act('review', response=response)
                self.assertEqual((gate['stage'], gate['reason']), (stage, 'approval'))
                self.assertTrue(gate['independent_review']['passed'])
                event = self.fixture.events()[-1]
                self.assertEqual((event['state'], event['reasonCode']), ('waiting', 'approval'))
                self.assertEqual(event['reviewerScore'], gate['independent_review']['score'])
                self.assertIs(event['reviewerPassed'], True)
                self.assertNotIn('quality', event)
                self.assertEqual(upload.call_count, stage - 1)
                with self.assertRaises(ValueError):
                    self.act('review', response=response)
                self.assertEqual(self.act('resume')['reason'], 'approval')
                accepted = self.act('approve', decision='合成用户确认当前版')
                self.assertEqual(accepted['stage'], stage + 1)
                self.assertEqual(upload.call_count, stage)

    def test_user_rejection_retains_review_and_returns_to_requirements(self):
        self.fixture.start()
        self.run_id = self.fixture.run_id
        self.fixture.act('submit', file='prd.md', html='demo.html')
        self.act('approve', decision='用户确认本版需求')
        self.fixture.act('submit', file='prd.md', review=samples.REVIEW)
        decision = '用户希望调整原型的按钮位置'
        retry = self.act('reject', decision=decision)
        event, fresh = self.fixture.events()[-2:]
        self.assertEqual((event['stage'], event['state'], event['reasonCode']), (2, 'failed', 'rejected'))
        self.assertEqual(event['reviewerScore'], 100)
        self.assertIs(event['reviewerPassed'], True)
        self.assertNotIn(decision, json.dumps(self.fixture.events(), ensure_ascii=False))
        self.assertEqual(retry['history'][-2]['reason'], 'rejected')
        self.assertEqual((fresh['stage'], fresh['attempt'], fresh['state']), (1, 2, 'running'))
        self.assertNotIn('reviewerScore', fresh)
        with self.assertRaises(ValueError):
            self.act('fail', reason='rejected')

    def test_opted_in_legacy_run_rechecks_implementation_at_review(self):
        # Existing sessions may acquire the review requirement at the current stage.
        with patch.object(self.engine, '_new_review_required', return_value=False):
            self.fixture.code()
        self.run_id = self.fixture.run_id
        state = self.root / '.local/buildflow' / self.run_id / 'state.json'
        data = json.loads(state.read_text())
        data['review_required'] = True
        state.write_text(json.dumps(data))
        self.act('check', kind='red', target=['add.py'], argv=samples.TEST)
        self.fixture.write('add.py', samples.PATCH)
        self.act('check', kind='green', argv=samples.TEST)
        self.fixture.preflight()
        code = self.act('submit', file='prd.md', changed=['add.py'], review=samples.REVIEW)
        self.assertEqual((code['stage'], code['reason']), (5, 'review'))
        packet = json.loads((self.root / code['review_request']['packet']).read_text())
        self.assertEqual(packet['evidence']['red'], 1)
        self.assertEqual(packet['evidence']['green'], 0)
        self.assertIn('add.py', packet['evidence']['implementation'])
        self.assertEqual(packet['evidence']['preflight']['scope'], samples.SCOPE)
        response = self.response(code)
        self.fixture.write('add.py', samples.PATCH + '# changed')
        with self.assertRaisesRegex(ValueError, 'Implementation changed'):
            self.act('review', response=response)
        self.fixture.write('add.py', samples.PATCH)
        self.assertEqual(self.act('review', response=response)['stage'], 6)
        self.act('check', kind='test', argv=samples.INTEGRATION)
        report = self.act('submit', file=self.fixture.write('report.md', samples.REPORT), review=samples.REVIEW)
        self.assertEqual(report['reason'], 'review')
        verify = json.loads((self.root / report['review_request']['packet']).read_text())
        self.assertEqual(verify['evidence']['handoff'], packet['evidence']['preflight'])
        release = self.act('review', response=self.response(report))
        self.assertEqual((release['stage'], release['reason']), (7, 'approval'))
        self.assertNotIn('reviewerScore', self.fixture.events()[-1])
        self.act('skip', decision='本地合成验收')
        with patch('artifacts.archive_stage', return_value={'status': 'disabled'}) as upload:
            archive = self.act('submit', file='report.md', knowledge=samples.VERIFIED)
            self.assertEqual((archive['stage'], archive['reason']), (8, 'review'))
            self.assertEqual(self.act('resume')['state'], 'waiting')
            upload.assert_not_called()
            complete = self.act('review', response=self.response(archive))
            self.assertEqual(complete['state'], 'completed')
            with self.assertRaises(ValueError):
                self.act('revise', decision='已归档的任务不能重新打开')
            upload.assert_called_once()

    def test_addition_returns_to_requirements_without_replaying_notes(self):
        self.fixture.start()
        self.run_id=self.fixture.run_id
        view=self.act('add',decision='增加批量计算筛选条件')
        self.assertEqual(view['attempt'],2)
        event=self.fixture.events()[-1]
        self.assertEqual((event['changeCode'],event['requirementVersion']),('addition',2))
        self.assertNotIn('筛选',json.dumps(event,ensure_ascii=False))
