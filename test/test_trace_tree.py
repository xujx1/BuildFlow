import sys, json, tempfile, unittest
from pathlib import Path
from unittest.mock import Mock,patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'client'))
from flow import Flow
from langfuse import Service

class TraceTree(unittest.TestCase):
    def test_confirmed_tree_and_return(self):
        with tempfile.TemporaryDirectory() as folder:
            site=[]
            service=Service(['synthetic','test'])
            service.call=Mock(side_effect=OSError())
            c=Flow(Path(folder),'thread',site.append,service.observe)
            r=c.start('buildflow')
            with patch('flow.now',return_value=10000):
                c.stage(r,1,'running')
                c.stage(r,1,'superseded',reason='revision')
                c.stage(r,1,'running',attempt=2,from_stage=1,from_attempt=1,change_code='revision')
                c.stage(r,1,'done',attempt=2)
                c.stage(r,6,'running')
                c.stage(r,6,'failed',reason='test')
                c.stage(r,5,'running',attempt=2)
                c.stage(r,5,'done',attempt=2,quality=100,checks=15)
            with patch('flow.now',return_value=13430):
                c.stage(r,8,'running')
                c.stage(r,8,'completed')
            self.assertGreater(c.flush(r),0)
            self.assertNotIn('trace',[e['payload']['kind'] for e in site])
            service.call=Mock(return_value={})
            self.assertEqual(c.flush(r),0)
            self.assertEqual(c.flush(r),0)
            spans=[s for call in service.call.call_args_list for s in call.args[1]['resourceSpans'][0]['scopeSpans'][0]['spans']]
            by_id={s['spanId']:s for s in spans}
            self.assertEqual(len(spans),len(by_id))
            root,=[s for s in spans if 'parentSpanId' not in s]
            self.assertEqual(int(root['endTimeUnixNano'])-int(root['startTimeUnixNano']),3430000000)
            for s in spans:
                if s!=root:self.assertIn(s['parentSpanId'],by_id)
            ack,=[e['payload'] for e in site if e['payload']['kind']=='trace']
            self.assertEqual(ack['traceId'],root['traceId'])
            self.assertEqual(site[6]['payload']['changeCode'],'return')
            self.assertIn('revision',json.dumps(spans))
            self.assertIn('return',json.dumps(spans))
            self.assertNotIn('thread',json.dumps(site))
