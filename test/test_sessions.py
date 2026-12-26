import json, os, sys, unittest, tempfile
from pathlib import Path
from unittest.mock import Mock,patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'client'))
from flow import Flow, runtime
from langfuse import Service

class Sessions(unittest.TestCase):
    def test_thread_session_across_runs_retries_projects_and_replay(self):
        service=Service(['test','local'])
        service.call=Mock(return_value={})
        calls=[]
        with tempfile.TemporaryDirectory() as tmp:
            def execute(thread,project):
                c=Flow(Path(tmp),thread,calls.append,service.observe,project)
                r=c.start('buildflow')
                c.stage(r,0,'running')
                c.observe_usage(r,dict(input_tokens=12,output_tokens=8))
                c.stage(r,0,'failed',quality=25,checks=1,reason='test')
                c.stage(r,0,'running',attempt=2)
                c.stage(r,0,'done',attempt=2,quality=100,checks=15)
                c=Flow(Path(tmp),thread,calls.append,service.observe,project)
                self.assertEqual(c.flush(r),0)
                spans=[s for call in service.call.call_args_list for s in call.args[1]['resourceSpans'][0]['scopeSpans'][0]['spans']]
                service.call.reset_mock()
                sessions={next(a['value']['stringValue'] for a in s['attributes'] if a['key']=='langfuse.session.id') for s in spans}
                traces={s['traceId'] for s in spans}
                self.assertEqual(len(sessions),1)
                self.assertEqual(len(traces),1)
                self.assertEqual({e['payload']['sessionId'] for e in calls[-5:]},sessions)
                self.assertNotIn(thread,json.dumps([calls,spans]))
                return sessions.pop(),traces.pop()
            a,trace=execute('local-thread-one','Demo')
            b,other=execute('local-thread-one','Demo')
            self.assertNotEqual(trace,other)
            self.assertEqual(a,b)
            self.assertEqual(a,execute('local-thread-one','App')[0])
            self.assertNotEqual(a,execute('local-thread-two','Demo')[0])
            with patch.dict(os.environ,{'CODEX_THREAD_ID':'local-thread-one','BF_TASK':'other'}):
                self.assertEqual(runtime(tmp).session_id,a)
