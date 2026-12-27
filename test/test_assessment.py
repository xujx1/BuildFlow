import sys, unittest, tempfile, json
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'client'))
from flow import Flow
from langfuse import Service

class Signals(unittest.TestCase):
    def setUp(self):
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.rows=[]
        self.s=Service(['test','test'])
        self.s.call=Mock(return_value={})
        self.c=Flow(Path(d.name),'thread',self.rows.append,self.s.observe)
        self.addCleanup(self.c.db.close)
        self.r=self.c.start('buildflow')
        self.c.stage(self.r,1,'running')
        self.c.stage(self.r,1,'done',reviewer_score=100,reviewer_passed=True)
        self.c.stage(self.r,6,'running')

    def test_rejection_requires_repair_then_retest(self):
        def sign(ref,ok):
            self.c.assess(self.r,dict(metric='signoff',ref=ref,score=92 if ok else 60,accepted=ok))
        sign('first',False)
        with self.assertRaises(ValueError):
            sign('too-early',True)
        self.c.stage(self.r,5,'running',attempt=2)
        self.c.stage(self.r,5,'done',attempt=2)
        self.c.stage(self.r,6,'running',attempt=2)
        with self.assertRaises(ValueError):
            sign('no-test',True)
        self.c.stage(self.r,6,'done',attempt=2)
        sign('second',True)
        self.c.stage(self.r,8,'completed')
        with self.assertRaises(ValueError):
            sign('after-close',True)
        self.c.flush(self.r)
        self.assertEqual([e['payload']['score'] for e in self.rows if e['payload'].get('metric')=='signoff'],[60,92])

    def test_trace_correlates_case_without_raw_input(self):
        self.c.assess(self.r,dict(metric='case',ref='case-private',requirement='target-private',result='passed'))
        self.c.flush(self.r)
        payload=next(e['payload'] for e in self.rows if e['payload'].get('metric')=='case')
        spans=str(self.s.call.call_args_list)
        self.assertIn(payload['ref'],spans)
        self.assertIn(payload['requirement'],spans)
        self.assertNotIn('case-private',spans)

    def test_private_assessment(self):
        def post(**kw):return self.c.assess(self.r,kw)
        issue=dict(metric='defect',ref='private-id',sourceStage=1,sourceAttempt=1,points=5,reason='scope')
        self.assertTrue(post(**issue))
        self.assertFalse(post(**issue))
        with self.assertRaises(ValueError):post(**dict(issue,points=4))
        with self.assertRaises(ValueError):post(metric='resolved',ref='other')
        post(metric='resolved',ref='private-id')
        for result in ('planned','failed','passed'):
            post(metric='case',ref='case-private',requirement='target-private',result=result)
        post(metric='rescore',ref='change-private',stage=1,attempt=1,reason='correction',score=96)
        post(metric='signoff',ref='decision-private',score=88,accepted=False)
        for patch in [dict(score=True),dict(comment='no'),dict(stage=4),dict(score=-2)]:
            with self.assertRaises(ValueError):post(**dict(dict(metric='signoff',ref='next',score=55,accepted=True),**patch))
        self.assertEqual(self.c.flush(self.r),0)
        self.assertEqual(len([x for x in self.rows if x['payload']['kind']=='assessment']),7)
        self.assertNotIn('private',json.dumps(self.rows)+str(self.s.call.call_args_list))
        self.assertIn('buildflow.assessment.signoff',str(self.s.call.call_args_list))
        with self.assertRaisesRegex(ValueError,'rejected delivery'):
            self.c.stage(self.r,8,'completed')
        self.c.stage(self.r,5,'done',attempt=2)
        self.c.stage(self.r,6,'done',attempt=2)
        post(metric='signoff',ref='confirmed',score=92,accepted=True)
        self.c.stage(self.r,8,'completed')
        with self.assertRaises(ValueError):post(**issue)

    def test_incremental_usage(self):
        u=dict(input_tokens=100,output_tokens=25,cached_input_tokens=30,cost_micros=4800)
        for k in ('a','a','b'):self.c.observe_usage(self.r,u,k)
        self.assertEqual(self.c.flush(self.r),0)
        usage=[r['payload'] for r in self.rows if r['payload']['kind']=='usage']
        self.assertEqual([p['tokens'] for p in usage],[125,250])
        self.assertEqual(sum(p['costMicros'] for p in usage),9600)
        self.assertIn('langfuse.observation.usage_details',str(self.s.call.call_args_list))

    def test_scoped_app_server_meter(self):
        from operations import meter
        def event(thread,turn,last,total):
            return json.dumps(dict(method='thread/tokenUsage/updated',params=dict(threadId=thread,turnId=turn,
                tokenUsage=dict(last=dict(inputTokens=last,outputTokens=2),total=dict(inputTokens=total,outputTokens=5)))))
        stream=[event('other','u',9,90),event('thread','v',9,75),event('thread','u',15,115),event('thread','u',15,115),event('thread','u',7,122)]
        for _ in range(2):meter(self.c,self.r,'u',stream)
        self.c.flush(self.r)
        self.assertEqual([e['payload']['tokens'] for e in self.rows if e['payload']['kind']=='usage'],[17,26])
        self.assertNotIn('thread',json.dumps(self.rows))
