from pathlib import Path
import os, json, sys, subprocess, tempfile, unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'client'))
import flow, worker, operations, vault

class RuntimeTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name).resolve()
        self.sent=[]
        self.c=flow.Flow(self.root/'.local','one',self.sent.append)
        self.run=self.c.start('buildflow')
        self.c.stage(self.run,0,'running')

    def test_count_json_stream_once(self):
        data=[json.dumps({'type':'turn.completed','usage':{'input_tokens':90,'cached_input_tokens':80,'output_tokens':5,'prompt':'secret'}}),
              '{"type":"item.completed","item":{"text":"secret"}}','broken']
        for _ in range(2):self.assertEqual(operations.collect(self.c,self.run,data,'turn-1'),95)
        self.assertEqual(operations.collect(self.c,self.run,data,'turn-2'),190)
        self.c.stage(self.run,0,'done',quality=75,checks=7)
        self.c.flush(self.run)
        self.assertEqual(len(self.sent),4)
        self.assertNotIn('secret',str(self.sent))
        result=self.sent[-1]['payload']
        self.assertEqual(result['tokens'],190)
        self.assertGreaterEqual(result['elapsedMs'],0)
        with self.assertRaises(ValueError):self.c.stage(self.run,3,'failed',quality=101)

    def test_worker_retry_and_heartbeat_stop(self):
        calls=[]
        def post(e):
            calls.append(e)
            if len(calls)==1:raise OSError('offline')
        self.c.sender=post
        def sleep(_):
            self.c.stage(self.run,1,'waiting',reason='approval')
        worker.watch(self.c,self.run,sleep,budget=1)
        self.assertEqual([x['payload']['kind'] for x in calls],['stage','heartbeat','stage','stage'])
        self.assertEqual(calls[0],calls[2])
        self.assertEqual(self.c.flush(self.run),0)

    def test_resume_same_thread_only(self):
        other=flow.Flow(self.c.folder,'two',self.sent.append)
        with self.assertRaises(ValueError):other.renew(self.run)
        client=flow.Flow(self.c.folder,'one',self.sent.append)
        client.renew(self.run)
        client.stage(self.run,8,'completed')
        with self.assertRaises(ValueError):client.renew(self.run)

    def test_historical_proof_requires_tracked_file(self):
        def git(*args):
            return subprocess.check_output(['git','-C',str(self.root),*args],text=True,stderr=subprocess.DEVNULL).strip()
        git('init')
        (self.root/'plan.md').write_text('test')
        git('add','plan.md')
        git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-m','test')
        sha=git('rev-parse','HEAD')
        self.c.stage(self.run,8,'completed')
        for bad in ['../plan.md','.local/queue.sqlite']:
            with self.assertRaises(ValueError):operations.evidence(self.c,self.run,1,sha,bad,True)
        for _ in range(2):operations.evidence(self.c,self.run,1,sha,'plan.md',True)
        self.c.flush(self.run)
        self.assertEqual(len(self.sent),3)
        self.assertEqual(self.sent[-1]['payload']['kind'],'evidence')
        self.assertNotIn('plan.md',str(self.sent))
        self.assertEqual(self.c.latest(self.run)['payload']['state'],'completed')

    def test_keychain_scope(self):
        fake={}
        def chain(k,value=None,delete=False):
            if delete:fake.pop(k,None)
            elif value:fake[k]=value
            else:return fake.get(k)
        with patch.object(vault,'keychain',side_effect=chain),patch.dict(os.environ,{},clear=True):
            cfg=dict(url='https://example.chatgpt.site',device_key='a'*32)
            vault.store(self.root,'Demo',cfg)
            self.assertEqual(vault.config(self.root,'Demo'),cfg)
            self.assertIsNone(vault.config(self.root,'Other'))
            with self.assertRaises(ValueError):flow.runtime(self.root)
            client=flow.runtime(self.root,'two','Demo')
            self.assertTrue(client.background)
            vault.store(self.root,'Demo',None)
            self.assertFalse(fake)

    def test_pending_data_never_follows_account_change(self):
        first={'url':'https://first.chatgpt.site','device_key':'a'*32,'lf':['alpha','example']}
        second={'url':'https://second.chatgpt.site','device_key':'b'*32,'lf':['beta','example']}
        with patch.dict(os.environ,{},clear=True),patch.object(vault,'config',side_effect=[first,second,first]):
            a=flow.runtime(self.root,'one')
            run=a.start('buildflow')
            a.stage(run,2,'running')
            b=flow.runtime(self.root,'one')
            b.sender=b.metrics=self.sent.append
            self.assertEqual(b.flush(run),1)
            with self.assertRaises(ValueError):b.heartbeat(run)
            self.assertEqual(self.sent,[])
            old=flow.runtime(self.root,'one')
            old.sender=old.metrics=self.sent.append
            self.assertEqual(old.flush(run),0)
            self.assertEqual(len(self.sent),2)

    def test_explicit_bind_of_offline_stage_queue_is_scoped_and_never_redirects(self):
        with patch.dict(os.environ,{},clear=True):
            offline=flow.runtime(self.root,'task','Pilot')
            run=offline.start('buildflow')
            offline.stage(run,0,'running')
            offline.stage(run,8,'completed')
            with self.assertRaises(ValueError):offline.bind_site(run)
            cfg=dict(url='https://example.chatgpt.site',device_key='a'*32)
            with patch.object(vault,'config',return_value=cfg):
                self.assertRaises(ValueError,flow.runtime(self.root,'other','Pilot').bind_site,run)
                self.assertRaises(ValueError,flow.runtime(self.root,'task','Other').bind_site,run)
                active=flow.runtime(self.root,'task','Pilot')
                active.sender=self.sent.append
                self.assertEqual(active.flush(run),2)
                self.assertEqual(active.delivery(run)['site'],'unbound')
                active.bind_site(run)
                self.assertEqual(active.flush(run),0)
                self.assertEqual(active.delivery(run)['site'],'delivered')
                self.assertEqual(len(self.sent),2)
                self.assertRaises(ValueError,active.stage,run,8,'completed')
                self.assertRaises(ValueError,active.bind_site,run)
            with patch.object(vault,'config',return_value=dict(cfg,device_key='b'*32)):
                self.assertRaises(ValueError,flow.runtime(self.root,'task','Pilot').bind_site,run)

    def test_session_name_uses_exact_thread_and_latest_safe_metadata(self):
        thread='a'*8+'-'+'b'*4+'-'+'c'*4+'-'+'d'*4+'-'+'e'*12
        index=self.root/'session_index.jsonl'
        def entry(id,name):return json.dumps(dict(id=id,thread_name=name))+'\n'
        with patch.dict(os.environ,{'CODEX_HOME':str(self.root)}):
            self.assertIsNone(flow.session_title(thread))
            index.write_text(entry(thread,'旧名称')+entry(thread,'测试 · 开发')+entry('different',thread))
            self.assertEqual(flow.session_title(thread),'测试 · 开发')
            index.write_text(entry(thread,'https://example.org/'))
            self.assertIsNone(flow.session_title(thread))

    def test_workspace_site_from_personal_feed_no_device_registration(self):
        feed=self.root/'feed'
        feed.mkdir()
        root=self.root/'AnotherProject'
        (root/'.buildflow').mkdir(parents=True)
        (root/'.buildflow/feed.json').write_text(json.dumps(str(feed)))
        credentials={}
        def chain(k,value=None):
            if value:credentials[k]=value
            return credentials.get(k)
        with patch.dict(os.environ,{},clear=True),patch.object(sys,'platform','darwin'),patch.object(vault,'keychain',side_effect=chain):
            vault.save_workspace(feed,'https://private.chatgpt.site','test-site-access')
            c=flow.runtime(root,'thread','AnotherProject')
            run=c.start('buildflow')
            c.stage(run,0,'running')
            self.assertTrue(c.permitted(run,0))
            self.assertIsNone(c.service)
            with patch('urllib.request.build_opener') as mock:
                response=mock.return_value.open.return_value.__enter__.return_value
                response.read.return_value=b'{"accepted":true}'
                self.assertEqual(c.flush(run),0)
                req=mock.return_value.open.call_args.args[0]
                self.assertNotIn('X-buildflow-key',req.headers)
                self.assertNotIn('test-site-access',req.data.decode())
                self.assertEqual(req.get_header('Oai-sites-authorization'),'Bearer test-site-access')
            self.assertFalse(flow.runtime(self.root,'thread','Anything').sender)
