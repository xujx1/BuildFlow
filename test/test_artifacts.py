"""Only synthetic documents and an isolated fake user CLI. Never invokes Feishu."""
import base64
import contextlib
import hashlib
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'client'))
import approve
import artifacts as a
import feishu_mcp as mcp
from flow import Flow

URL = 'https://my.feishu.cn/docx/abcdefghijklmnopqrst'
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.state = self.root/'.local'
        self.client = Flow(self.state,'synthetic-task',lambda _:None,project='Example')
        self.addCleanup(self.client.db.close)
        self.run = self.client.start('buildflow')
        self.body = ''
        self.download = b''
        self.image = PNG
        self.commands = []
        self.fail = None
        mock = patch.object(mcp, 'cli', side_effect=self.fake)
        mock.start()
        self.addCleanup(mock.stop)

    def fake(self, *args, root):
        self.assertEqual(root,self.root)
        command = args[1]
        self.commands.append(command)
        def opt(flag):
            return args[args.index(flag)+1]
        if command == '+import':
            self.assertEqual(opt('--folder-token'),'personal')
            self.body = opt('--name') + (root/opt('--file')).read_text()
        if command == '+media-insert':
            src = root/opt('--file')
            tag = 'img' if src.suffix == '.png' else 'source'
            attr = 'src' if tag == 'img' else 'token'
            self.body += f'<{tag} name="{src.name}" {attr}="abcdef"/>'
            if tag == 'source':
                self.download = src.read_bytes()
        if self.fail == command:
            raise TimeoutError()
        if command == '+media-download':
            dst = root/opt('--output')
            dst.write_bytes(self.image if dst.suffix == '.png' else self.download)
        if command == '+fetch':
            return {'document':{'content':self.body}}
        if command == '+import':
            return {'url':URL}

    def auth(self, *args):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            approve.main([*args,'--root',str(self.root)])
        return buf.getvalue().splitlines()[0]

    def enable(self):
        mcp.save(self.state/'project.json',{'project':'Example'})
        self.auth('enable','--project','Example','--run',self.run,'--folder','personal')

    def doc(self, stage=0, attempt=1):
        doc = a.product(self.root,self.run,stage,attempt)
        doc.parent.mkdir(parents=True,exist_ok=True)
        doc.write_text('# 合成项目\n\n## 初始目标\n\n准备个人练习记录。\n\n## 成功标准\n\n可以查看练习。')
        return doc

    def archive(self, stage=0, attempt=1, **kwargs):
        doc = a.product(self.root, self.run, stage, attempt)
        files = [doc] + ([doc.with_name('prototype.html'), doc.with_name('preview.png')] if stage == 1 else [])
        if all(file.is_file() for file in files):
            seal = [hashlib.sha256(file.read_bytes()).hexdigest() for file in files]
            mcp.save(doc.parent.parent/'state.json', dict(project='Example',run=self.run,
                steps=[dict(stage=stage,attempt=attempt,seal=seal,evaluation={'passed':True})]))
        return a.archive_stage(self.client,self.run,stage,attempt,root=self.root,**kwargs)

    def test_first_install_and_engine_approval(self):
        from engine import Engine
        self.auth('enable','--project','Example','--folder','personal')
        engine = Engine(self.root, self.client)
        with patch.object(engine, '_new_review_required', return_value=False):
            view = engine.start('buildflow', '合成练习加一')
        run = view['run']
        self.assertEqual(view['history'][0]['sync'],'verified')
        (self.root/'sample.html').write_text('<button onclick="this.innerText=2">1</button>')
        (self.root/'sample.png').write_bytes(PNG)
        (self.root/'sample.md').write_text('# 需求\n\n单击练习按钮后显示计数器新的数值。')
        view = engine.act(run, 'submit', file='sample.md', html='sample.html', preview='sample.png')
        self.assertEqual(view['state'],'waiting')
        self.assertEqual(self.commands.count('+import'),1)
        with self.assertRaises(ValueError):
            a.archive_stage(self.client,run,1,root=self.root)
        view = engine.act(run, 'approve', decision='确认此合成需求')
        self.assertEqual(view['history'][1]['sync'],'verified')
        self.assertEqual(self.commands.count('+import'),2)

    @patch.dict(os.environ, {'CODEX_THREAD_ID':'synthetic-task', 'BF_PROJECT':'Example'})
    def test_scope_and_mcp(self):
        doc = self.doc()
        self.assertEqual(self.archive()['status'],'disabled')
        self.auth('enable','--project','Example','--folder','personal','--run','another')
        self.assertEqual(self.archive()['status'],'disabled')
        self.enable()
        for bad in [doc.parent/'extra.md',self.root/'secret.md',self.doc(1)]:
            with self.assertRaises(ValueError):
                self.archive(document=bad)
        doc.write_text('file:///private/location')
        with self.assertRaises(ValueError):
            self.archive()
        doc.unlink()
        doc.symlink_to(self.doc(2))
        with self.assertRaises(ValueError):
            self.archive()
        self.assertFalse(self.commands)
        doc.unlink()
        self.doc()
        result = self.archive()
        self.assertEqual(result['status'],'verified')
        key = result['key']
        listing = {'id':1,'method':'tools/list'}
        def keys():
            return mcp.handle(listing,self.root)['result']['tools'][0]['inputSchema']['properties']['artifact']['enum']
        self.assertEqual(keys(),[key])
        count = len(self.commands)
        call = {'id':2,'method':'tools/call','params':{'name':'archive_stage_document','arguments':{'artifact':key}}}
        call['params']['arguments']['path'] = 'unknown.md'
        self.assertTrue(mcp.handle(call,self.root)['result']['isError'])
        self.auth('disable')
        del call['params']['arguments']['path']
        self.assertEqual(keys(),[])
        self.assertTrue(mcp.handle(call,self.root)['result']['isError'])
        self.assertEqual(len(self.commands),count)

    def test_mcp_requires_actual_host_and_matching_active_run(self):
        self.doc()
        self.enable()
        key = self.archive()['key']
        (self.root/'docs').mkdir()
        (self.root/'docs/manual.md').write_text('已明确审阅的手动资料。')
        manual = self.auth('pin',self.run,'3','design','docs/manual.md','--version','1',
                           '--project','Example','--title','Manual','--marker','手动资料')
        self.client.record_artifact(self.run,3,1,'design',1,'pending')
        def keys(**scope):
            listing = {'id':1,'method':'tools/list'}
            response = mcp.handle(listing,self.root,**scope)['result']
            return response['tools'][0]['inputSchema']['properties']['artifact']['enum']
        def blocked(artifact,**scope):
            call = {'id':2,'method':'tools/call','params':{
                'name':'archive_stage_document','arguments':{'artifact':artifact}}}
            return mcp.handle(call,self.root,**scope)['result'].get('isError',False)
        count = len(self.commands)
        for env in [{}, {'BF_TASK':'synthetic-task'}, {'CODEX_THREAD_ID':'another-thread'},
                    {'CODEX_THREAD_ID':'synthetic-task','BF_PROJECT':'Other'}]:
            with patch.dict(os.environ,env,clear=True):
                self.assertEqual(keys(),[])
                self.assertTrue(blocked(key))
        with patch.dict(os.environ,{'CODEX_THREAD_ID':'synthetic-task'},clear=True):
            self.assertEqual(keys(),[key])
            self.assertTrue(blocked(manual))
            self.assertEqual(keys(project_id='Other'),[])
            self.assertTrue(blocked(key,run_id='another'))
            self.assertEqual(len(self.commands),count)
            self.assertFalse(blocked(key))
            self.assertEqual(len(self.commands),count+1)
            self.auth('enable','--project','Example','--folder','personal')
            other = self.client.start('buildflow')
            self.assertEqual(keys(),[])
            self.assertTrue(blocked(key))
            self.assertEqual(keys(run_id=self.run),[key])
            self.assertEqual(keys(run_id=other),[])
            self.assertTrue(blocked(key,run_id=other))
            self.client.stage(other,8,'completed')
            self.assertEqual(keys(),[key])
            with self.client.db:
                self.client.db.execute('UPDATE sessions SET expires=0 WHERE run=?',(self.run,))
            self.assertEqual(keys(),[])
            self.assertTrue(blocked(key))
            self.client.renew(self.run)
            self.client.stage(self.run,8,'completed')
            self.assertEqual(keys(),[])
            self.assertTrue(blocked(key))
        self.assertEqual(len(self.commands),count+1)

    def test_mcp_discovery_has_no_side_effects(self):
        scope = self.root/'ordinary'
        scope.mkdir()
        with patch.dict(os.environ,{'CODEX_THREAD_ID':'ordinary-chat'},clear=True):
            listing = mcp.handle({'id':1,'method':'tools/list'},scope)
            self.assertEqual(listing['result']['tools'][0]['inputSchema']['properties']['artifact']['enum'],[])
            call = {'id':2,'method':'tools/call','params':{
                'name':'archive_stage_document','arguments':{'artifact':'unknown'}}}
            self.assertTrue(mcp.handle(call,scope)['result']['isError'])
        self.assertFalse((scope/'.local').exists())
        self.assertFalse(self.commands)

    def test_mcp_rechecks_session_while_waiting_for_lock(self):
        self.enable()
        self.doc()
        key = self.archive()['key']
        count = len(self.commands)
        original = mcp.locked
        @contextlib.contextmanager
        def ended(state):
            with original(state):
                self.client.stage(self.run,8,'completed')
                yield
        call = {'id':2,'method':'tools/call','params':{
            'name':'archive_stage_document','arguments':{'artifact':key}}}
        with patch.dict(os.environ,{'CODEX_THREAD_ID':'synthetic-task'},clear=True), patch.object(mcp,'locked',ended):
            self.assertTrue(mcp.handle(call,self.root)['result']['isError'])
        self.assertEqual(len(self.commands),count)

    def test_recovered_prd_defers_missing_media_to_sync(self):
        self.enable()
        doc = self.doc(1)
        doc.with_name('prototype.html').write_text('<button>查看练习</button>')
        doc.with_name('preview.png').write_bytes(PNG)
        self.fail = '+import'
        result = self.archive(1)
        self.assertEqual(result['status'],'pending')
        self.fail = None
        with patch.dict(os.environ,{},clear=True):
            self.assertEqual(self.auth('recover',result['key'],'--url',URL),'pending')
        row = mcp.load(self.state/'artifacts.json')[result['key']]
        self.assertEqual((row['status'],row['url']),('pending',URL))
        self.assertEqual(self.commands,['+import','+fetch'])
        self.assertEqual(self.archive(1)['status'],'verified')
        self.assertEqual(self.commands.count('+import'),1)
        self.assertEqual(self.commands.count('+media-insert'),2)

    def test_all_stages_versioning_and_scoped_node_events(self):
        self.enable()
        for i, kind in enumerate(a.DOCS):
            doc = self.doc(i)
            if i == 1:
                doc.with_name('prototype.html').write_text('<button>查看练习</button>')
                doc.with_name('preview.png').write_bytes(PNG)
            receipt = self.archive(i)
            self.assertEqual(receipt['status'],'verified')
            self.assertEqual(receipt['version'],1)
            self.assertEqual(self.archive(i)['key'],receipt['key'])
            event = json.loads(self.client.db.execute('SELECT event FROM queue ORDER BY seq DESC LIMIT 1').fetchone()[0])
            self.assertEqual(event['payload'],dict(project='Example',kind='artifact',sync='verified',
                version=1,stage=i,attempt=1,doc=kind,url=URL))
        self.assertEqual(self.commands.count('+import'),9)
        self.assertEqual(self.commands.count('+media-insert'),2)
        doc.write_text('更新正文，不得覆盖原版本')
        self.assertEqual(self.archive(8)['version'],2)
        self.doc(8,2)
        self.assertEqual(self.archive(8,2)['version'],1)
        cfg = mcp.load(self.state/'approved.json')
        self.assertEqual(len(cfg['items']),11)
        self.assertTrue((self.state/'approved-blobs').exists())
        self.assertNotIn('更新正文',str(cfg))

    def test_unapproved_engine_stage_and_changed_seal(self):
        doc = self.doc()
        self.enable()
        step = dict(stage=0,attempt=1,seal=[hashlib.sha256(doc.read_bytes()).hexdigest()])
        for passed in (False, True):
            step['evaluation'] = {'passed': passed}
            mcp.save(doc.parent.parent/'state.json', dict(project='Example',run=self.run,steps=[step]))
            if passed:
                doc.write_text('修改了未获确认的新版本')
            with self.assertRaises(ValueError):
                a.archive_stage(self.client,self.run,0,root=self.root)
        self.assertFalse(self.commands)

    def test_pending_recovery_no_duplicate(self):
        self.doc()
        self.enable()
        self.fail = '+import'
        result = self.archive()
        self.assertEqual(result['status'],'pending')
        self.fail = None
        self.assertEqual(self.archive()['status'],'pending')
        self.assertEqual(self.commands,['+import'])
        for url in ['https://outside.invalid/docx/abcdefghijklmnop', URL+'?query=bad']:
            with self.assertRaises(ValueError):
                self.auth('recover',result['key'],'--url',url)
        old = self.body
        self.body = 'Unrelated title'
        with self.assertRaises(ValueError):
            self.auth('recover',result['key'],'--url',URL)
        self.body = old
        self.assertEqual(self.auth('recover',result['key'],'--url',URL),'verified')
        self.fail = '+fetch'
        self.assertEqual(self.archive()['status'],'pending')
        self.fail = None
        self.assertEqual(self.archive()['status'],'verified')
        self.assertEqual(self.commands.count('+import'),1)

    def test_sync_disabled_sealed_products_after_close(self):
        from engine import Engine
        engine=Engine(self.root,self.client)
        with patch.object(engine,'_new_review_required',return_value=False):
            run=engine.start('buildflow','合成归档练习')['run']
        self.assertEqual(engine.act(run,'status')['history'][0]['sync'],'disabled')
        self.client.stage(run,8,'completed')
        self.auth('enable','--project','Example','--folder','personal')
        with self.assertRaises(ValueError):
            self.client.record_artifact(run,0,1,'notes',1,'pending')
        self.assertEqual(engine.act(run,'sync')['history'][0]['sync'],'verified')
        engine.act(run,'sync')
        self.assertEqual(self.commands.count('+import'),1)
        with self.assertRaises(ValueError):self.client.session(run)

    def test_closed_session_only_retries_exact_pending_version(self):
        doc = self.doc()
        self.enable()
        self.fail = '+fetch'
        self.assertEqual(self.archive()['status'], 'pending')
        self.client.stage(self.run, 8, 'completed')
        self.fail = None
        self.assertEqual(self.archive()['status'], 'verified')
        count = len(self.commands)
        with self.assertRaises(ValueError):
            self.archive()
        doc.write_text('已关闭后改写原始产物。')
        with self.assertRaises(ValueError):
            self.archive()
        self.assertEqual(len(self.commands),count)
        self.assertEqual(len(mcp.load(self.state/'approved.json')['items']),1)

    def test_reimport_requires_unbound_pending_receipt(self):
        self.doc()
        self.enable()
        self.fail = '+import'
        key = self.archive()['key']
        self.fail = None
        self.body = ''
        self.assertEqual(self.auth('recover',key,'--retry-import'),'verified')
        with self.assertRaises(ValueError):
            self.auth('recover',key,'--retry-import')
        self.assertEqual(self.commands.count('+import'),2)

    def test_media_readback_failure_and_resume(self):
        self.enable()
        doc = self.doc(1)
        doc.with_name('prototype.html').write_text('<button>查看练习</button>')
        doc.with_name('preview.png').write_bytes(PNG)
        self.fail = '+media-insert'
        self.assertEqual(self.archive(1)['status'],'pending')
        self.fail = None
        self.assertEqual(self.archive(1)['status'],'verified')
        before = self.body
        self.body = self.body.replace('src="abcdef"', 'src="https://example.invalid/file"')
        count = self.commands.count('+media-download')
        self.assertEqual(self.archive(1)['status'],'pending')
        self.assertEqual(self.commands.count('+media-download'),count)
        self.body = before
        self.image = b'wrong'
        self.assertEqual(self.archive(1)['status'],'pending')
        self.image = PNG
        self.download = b'wrong'
        self.assertEqual(self.archive(1)['status'],'pending')
        self.assertEqual(self.commands.count('+media-insert'),2)
        self.assertEqual(self.commands.count('+import'),1)

    def test_reconcile_legacy_prd_without_remote_mutation(self):
        doc = self.root/'docs/PRD.md'
        doc.parent.mkdir()
        doc.write_text('# Original\nBF01')
        (self.root/'demo.html').write_bytes(b'<button>Try</button>')
        (self.root/'graph.png').write_bytes(PNG)
        media = ['--html','demo.html','--preview','graph.png']
        legacy = self.auth('pin','sample','1','prd','docs/PRD.md','--version','1',
                          '--title','Approved','--marker','BF01','--folder','personal',*media)
        with mcp.locked(self.state):
            cfg = mcp.load(self.state/'approved.json')
            cfg['items'][legacy].pop('snapshot')
            mcp.save(self.state/'approved.json',cfg)
        mcp.publish(legacy,self.root)
        doc.write_text('# Updated\nBF01\nBF02')
        with self.assertRaises(ValueError):
            mcp.publish(legacy,self.root)
        self.body += 'BF02<img name="graph.png" token="abcdef"/><source token="abcdef" name="demo.html"/>'
        self.commands.clear()
        for _ in range(2):
            self.assertEqual(self.auth('reconcile',legacy,'--marker','BF02',*media),'BuildFlow.sample.prd.1.v2')
        self.assertEqual(self.commands,['+fetch','+media-download','+media-download']*2)
        self.assertEqual(len(mcp.load(self.state/'artifacts.json')),2)

    def test_nonportable_html_is_rejected_before_rendering(self):
        doc = self.doc(1)
        page = doc.with_name('prototype.html')
        page.write_text('<script src="https://assets.example.invalid/main.js"></script>')
        with patch('artifacts.subprocess.run') as launch:
            with self.assertRaises(ValueError):
                a.prepare_prototype(self.root,doc,page)
            launch.assert_not_called()
        self.assertFalse(self.commands)

    def test_offline_prototype_and_loopback_only(self):
        doc = self.doc(1)
        page = doc.with_name('prototype.html')
        page.write_text('<!doctype html><h1>合成练习</h1><button onclick="this.innerText=1">开始</button>')
        html, preview = a.prepare_prototype(self.root,doc,page)
        self.assertIn('onclick',html.read_text())
        self.assertGreater(preview.stat().st_size,10000)
        before = hashlib.sha256(preview.read_bytes()).digest()
        a.prepare_prototype(self.root,doc)
        self.assertEqual(before,hashlib.sha256(preview.read_bytes()).digest())
        self.assertEqual(doc.read_text().count('http://127.0.0.1:48761/'),1)
        with a.preview_server(self.root,self.run,port=0) as server:
            thread = threading.Thread(target=server.serve_forever,daemon=True)
            thread.start()
            try:
                origin = 'http://127.0.0.1:'+str(server.server_port)
                with urllib.request.urlopen(origin,timeout=3) as res:
                    self.assertEqual(res.read(),html.read_bytes())
                    self.assertIn("default-src 'none'",res.headers['Content-Security-Policy'])
                for req in (origin+'/../approved.json',urllib.request.Request(origin,headers={'Host':'other.invalid'})):
                    with self.assertRaises(urllib.error.HTTPError):
                        urllib.request.urlopen(req, timeout=3)
            finally:
                server.shutdown()
                thread.join()
