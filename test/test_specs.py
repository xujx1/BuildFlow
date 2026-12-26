import json, pathlib, shutil, sys, tempfile, unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'client'))
import specs

@unittest.skipUnless(shutil.which('openspec'),'public OpenSpec CLI optional')
class Knowledge(unittest.TestCase):
    def test_knowledge(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve()
            steps=[dict(stage=0,state='done',attempt=1),dict(stage=1,state='running',attempt=1)]
            data=dict(product='b',run='1'*32,project='Example',goal='测试个人日历的本机筛选',steps=steps)
            sid='bf-'+'1'*32
            self.assertEqual(specs.sync(root,data,sid)['status'],'disabled')
            specs.enable(root)
            result=specs.sync(root,data,sid)
            self.assertEqual(result['status'],'active')
            change=root/'openspec/changes'/result['change']
            for name in ('proposal.md','tasks.md','design.md'):
                self.assertTrue((change/name).is_file())
            self.assertIn('[ ]',(change/'tasks.md').read_text())
            steps[1]['state']='done'
            steps.extend(dict(stage=i,state='done',attempt=1) for i in range(2,8))
            steps.append(dict(stage=8,state='completed',attempt=1,knowledge='筛选结果保留月份。'))
            self.assertEqual(specs.sync(root,data,sid)['status'],'archived')
            self.assertFalse(change.exists())
            self.assertEqual(specs.sync(root,data,sid)['status'],'archived')
            self.assertFalse(specs.list_specs(root,'c'))
            self.assertIn('保留月份',str(specs.list_specs(root,'b')))
            data['run']='a'*32
            steps[-1]['knowledge']='第二轮保留年份。'
            self.assertEqual(specs.sync(root,data,sid)['status'],'archived')
            self.assertEqual(len(specs.list_specs(root,'b')),1)
            self.assertIn('保留年份',str(specs.list_specs(root,'b')))

    def test_refuse_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=pathlib.Path(tmp).resolve()
            (path/'openspec').symlink_to(path)
            with self.assertRaises(ValueError):specs.enable(path)
