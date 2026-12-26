import sys,unittest,tempfile,pathlib,json
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'client'))
from flow import Flow
class ClientTest(unittest.TestCase):
 def setUp(self):
    self.dir=tempfile.TemporaryDirectory()
    self.addCleanup(self.dir.cleanup)
    self.calls=[]
    self.client=Flow(pathlib.Path(self.dir.name),'task-1',self.calls.append)
 def test_gate(self):
    for name in ('','other',None):
        with self.assertRaises(ValueError): self.client.start(name)
    for fun in [self.client.heartbeat,self.client.flush]:
        with self.assertRaises(ValueError): fun('unknown')
    self.assertEqual(self.calls,[])
 def test_scope(self):
    run=self.client.start('buildflow')
    other=Flow(pathlib.Path(self.dir.name),'other-task',self.calls.append)
    with self.assertRaises(ValueError):other.stage(run,2,'running')
    self.assertEqual(self.calls,[])
    self.client.stage(run,1,'running')
    self.client.stage(run,1,'waiting',reason='approval')
    self.client.stage(run,1,'done')
    self.client.stage(run,2,'skipped')
    self.client.stage(run,3,'completed')
    with self.assertRaises(ValueError):self.client.heartbeat(run)
    self.client.flush(run)
    self.assertEqual([e['seq'] for e in self.calls],list(range(1,6)))
    self.assertNotIn('task-1',json.dumps(self.calls))
 def test_offline(self):
    run=self.client.start('buildflow')
    self.client.stage(run,0,'running')
    self.client.sender=lambda e: (_ for _ in ()).throw(OSError())
    self.assertEqual(self.client.flush(run),1)
    self.client.sender=self.calls.append
    self.assertEqual(self.client.flush(run),0)
    self.assertEqual(self.client.flush(run),0)
    self.assertEqual(len(self.calls),1)
 def test_metrics_do_not_block_database(self):
    def fail(e):raise OSError()
    self.client.metrics=fail
    r=self.client.start('buildflow')
    self.client.stage(r,1,'done')
    self.assertEqual(self.client.flush(r),1)
    self.assertEqual(len(self.calls),1)
    metrics=[]
    self.client.metrics=metrics.append
    self.assertEqual(self.client.flush(r),0)
    self.assertEqual(len(self.calls),1)
    self.assertEqual(len(metrics),1)
 def test_unapproved_prd_cannot_be_uploaded(self):
    import feishu_mcp as f
    from unittest.mock import patch
    import hashlib
    tmp=pathlib.Path(self.dir.name)
    (tmp/'docs').mkdir()
    (tmp/'docs/doc.md').write_text('test')
    item={'file':'doc.md','sha256':hashlib.sha256(b'test').hexdigest()}
    key='BuildFlow.task.prd.1.v1'
    (tmp/'approved.json').write_text(json.dumps({'items':{key:item}}))
    with patch.multiple(f,STATE=tmp,ROOT=tmp,REG=tmp/'registry.json'),patch.object(f,'cli') as cli:
        with self.assertRaises(ValueError):f.publish(key)
        cli.assert_not_called()
 def test_expiry_and_prior_session(self):
    r=self.client.start('buildflow','quick','tool')
    self.client.stage(r,0,'running')
    with self.client.db:self.client.db.execute('UPDATE sessions SET expires=0 WHERE run=?',(r,))
    with self.assertRaises(ValueError): self.client.stage(r,1,'done')
    with self.assertRaises(ValueError): self.client.heartbeat(r)
    self.assertEqual(self.calls,[])
    self.assertEqual(self.client.flush(r),0)
    nxt=self.client.start('buildflow','standard','prototype',r)
    self.client.stage(nxt,0,'running')
    self.client.flush(nxt)
    self.assertEqual(self.calls[-1]['payload']['previousRun'],r)
