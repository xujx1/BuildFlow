import pathlib,tempfile,sys,unittest,json,hashlib
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'client'))
import review,rubrics

class Review(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=pathlib.Path(tmp.name).resolve()
        self.s=dict(stage=6,attempt=1,test=0)
        self.data=dict(project='Demo',run='a'*32,product='b',steps=[self.s],goal='not shared')
        self.dir=self.root/'.local/buildflow'/self.data['run']/'06-001'
        self.dir.mkdir(parents=True)
        self.file=self.dir/'verify.md'
        self.file.write_text('reviewed')
        self.s['seal']=[hashlib.sha256(self.file.read_bytes()).hexdigest()]
        self.resource=dict(product='b',source='langfuse',digest='1'*64,rubric_version=7,rubric=rubrics.backup(6,'b'))
        self.args=(self.root,self.data,self.s,self.resource,[self.file])
        self.s['review_request']=review.prepare(*self.args)
        self.response=self.dir/'review-response.json'
        self.answer=dict(review_id=self.s['review_request']['review_id'],reviewer='subagent-review',
                         checks=[dict(index=i,passed=True,evidence='阶段证据来自验收记录第%d项'%i) for i in range(4)])
    def accept(self):
        self.response.write_text(json.dumps(self.answer))
        return review.accept(*self.args,self.response)
    def test_response(self):
        self.assertNotIn('not shared',(self.root/self.s['review_request']['packet']).read_text())
        self.assertTrue(self.accept()['passed'])
        self.answer['checks'][1]['passed']=False
        self.assertFalse(self.accept()['passed'])
        self.answer['checks'].pop()
        with self.assertRaises(ValueError):self.accept()
    def test_review_binding(self):
        self.data['project']='Wrong'
        with self.assertRaises(ValueError):self.accept()
        self.data['project']='Demo'
        self.resource['rubric_version']=8
        with self.assertRaises(ValueError):self.accept()
        self.resource['rubric_version']=7
        self.file.write_text('changed')
        with self.assertRaises(ValueError):self.accept()
    def test_replay(self):
        self.answer['review_id']='foo'
        with self.assertRaises(ValueError):self.accept()
