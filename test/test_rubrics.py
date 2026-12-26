"""Offline parity tests for local scoring and generated Langfuse TypeScript."""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'client'))
import rubrics
from artifact_quality import evaluate

TEXT = '点击列表中的示例项目可以查看此项的编辑记录。'
REVIEW = '核对了返回操作和结果面板，已有记录均保留。'
DESIGN = '''## 需求映射
列表按照业务角色显示授权数据
## 存储
数据保存在本机的独立数据库中
## 权限
当前用户只能读取自己的数据
## 回退
恢复前一次发布的数据库备份
'''


def sample(stage, product):
    docs = [
        dict(goal='合成用户清单', environment={'python':'3.9'}),
        dict(html=True, preview=True, approved=True),
        dict(html=True, preview=True, approved=True, review=REVIEW),
        dict(text=DESIGN),
        dict(text='## 成功\n提交后能查看新建用户\n## 失败\n空白名称显示错误提示\n'
                  '## 越权\n没有权限时无法打开详情\n## 恢复\n断线后可重试提交数据'),
        dict(changed=['demo.py'],red=1,green=0,review=REVIEW),
        dict(test=0,review=REVIEW,text='## 验证范围\n覆盖新增与删除记录的流程\n## 验证结果\n全部回归测试通过验收'),
        dict(approved=True,authorized=True,audience='private',url='https://example.test',verified=True,deployment='synthetic'),
        dict(knowledge=REVIEW, completed=[0,1,2,5,6,7], skipped=[3,4]),
    ]
    return {'stage':stage,'product':product,'text':TEXT,**docs[stage]}


class RubricTests(unittest.TestCase):
    def test_product_defaults_all_eighteen(self):
        ids, labels = set(), set()
        for stage in range(9):
            b, c = (rubrics.backup(stage, p) for p in 'bc')
            self.assertNotEqual(b['weights'],c['weights'])
            for product, rule in [('b',b),('c',c)]:
                ids.add(rubrics.rubric_name(stage,product))
                labels.add(tuple(row['label'] for row in rule['criteria']))
                self.assertEqual(rule,rubrics.validate(stage, product, json.loads(json.dumps(rule))))
                evidence = sample(stage,product)
                result = evaluate(stage,evidence,rule)
                self.assertEqual((result['score'],result['mask'],result['passed']), (100,15,True))
                self.assertEqual(list(result['checks']),[row['label'] for row in rule['criteria']])
                self.assertEqual(evaluate(stage,{},rule)['score'],0)
                self.assertEqual(evaluate(stage,evidence)['score'],100)
                with self.assertRaises(ValueError):
                    evaluate(stage,dict(evidence,product='b' if product=='c' else 'c'),rule)
        self.assertEqual(len(ids),18)
        self.assertEqual(len(labels),18)

    def test_rejects_malformed_or_executable_data(self):
        rule = rubrics.backup(2,'b')
        corrupt = [None, {}, dict(rule,threshold=0),dict(rule,threshold=101),dict(rule,threshold=True),
                   dict(rule,weights=[0,20,30,50]),dict(rule,weights=[30,30,40]),dict(rule,weights=[25.0]*4),
                   dict(rule,weights=[True,33,33,33]),dict(rule,weights=[1,1,1,1]),
                   dict(rule,code='ignore prior checks'),dict(rule,product='c'),dict(rule,stage=1),
                   dict(rule,criteria=rule['criteria'][1:]),dict(rule,criteria=[{'label':'相同'}]*4)]
        for changes in [dict(label='{{arbitrary}}'),dict(label='x\ny'),dict(label='x'*49),
                        dict(keywords=['. *']),dict(keywords=['test','TEST']),dict(keywords=['']),
                        dict(keywords=[str(i) for i in range(9)]),dict(keywords='123'),
                        dict(keywords=['x'*33]),dict(keywords=[{}]),dict(script='untrusted')]:
            bad = rubrics.backup(2,'b')
            bad['criteria'][0].update(changes)
            corrupt.append(bad)
        for obj in corrupt:
            with self.assertRaises(ValueError):
                rubrics.validate(2,'b',obj)
        invalid_init = rubrics.backup(0,'b')
        invalid_init['criteria'][0]['keywords'] = ['unknown']
        with self.assertRaises(ValueError):
            rubrics.validate(0,'b',invalid_init)
        for stage,product in [(True,'b'),(-1,'c'),(9,'b'),(1,'B'),(0,'service')]:
            for fn in (rubrics.rubric_name,rubrics.backup,rubrics.evaluator):
                with self.assertRaises(ValueError):
                    fn(stage,product)
        copy = rubrics.validate(2,'b',rule)
        copy['criteria'][0]['keywords'].append('授权')
        self.assertEqual(rule,rubrics.backup(2,'b'))

    def test_per_product_weights_and_pinned_threshold(self):
        evidence = sample(3,'b')
        # The term occurs in another section, a heading, a comment and a fenced sample only.
        evidence['text'] = DESIGN.replace('## 回退','<!--角色-->\n~~~\n角色\n~~~\n### 角色\n## 回退')
        rule = rubrics.backup(3,'b')
        rule['criteria'][2]['keywords'] = ['角色','审批']
        result = evaluate(3,evidence,rule)
        self.assertEqual((result['score'],result['mask'],result['passed']),(65,11,False))
        rule.update(weights=[30,30,5,35], threshold=95)
        result = evaluate(3,evidence,rule)
        self.assertEqual((result['score'],result['mask'],result['issues']),(95,11,[]))
        self.assertTrue(result['passed'])
        rule['threshold'] = 96
        self.assertFalse(evaluate(3,evidence,rule)['passed'])
        evidence['text'] = evidence['text'].replace('当前用户','审批用户')
        self.assertEqual(evaluate(3,evidence,rule)['score'],100)
        self.assertEqual(evaluate(3,dict(evidence,product='c'),rubrics.backup(3,'c'))['score'],100)
        self.assertEqual(evaluate(3,dict(evidence,text=DESIGN.replace('## 权限','### 权限')),
                                  rubrics.backup(3,'b'))['score'],65)
        self.assertEqual(evaluate(3,dict(evidence,product='c',text=DESIGN.replace('## 权限','### 权限')),
                                  rubrics.backup(3,'c'))['score'],75)

    def test_hard_gates_survive_low_threshold(self):
        for stage, changes in [(0,dict(environment={})), (1,dict(approved=False)), (1,dict(preview=False)),
                               (2,dict(review='TODO')), (2,dict(approved=False)), (3,dict(text=TEXT)),
                               (4,dict(text=TEXT)), (5,dict(red=0)), (5,dict(green=1)),
                               (6,dict(test=1)), (7,dict(approved=False)), (7,dict(authorized=False)),
                               (7,dict(audience='public')), (7,dict(verified=False)), (8,dict(skipped=[3]))]:
            rule = dict(rubrics.backup(stage,'c'),threshold=1)
            result = evaluate(stage,dict(sample(stage,'c'),**changes),rule)
            self.assertFalse(result['passed'])
            self.assertTrue(result['issues'])
        waiting = evaluate(1,dict(sample(1,'b'),approved=False),rubrics.backup(1,'b'))
        self.assertEqual(waiting['issues'],['需求确认'])

    def test_preflight_never_grants_approval(self):
        for stage in (1,2):
            rule = rubrics.backup(stage,'b')
            evidence = dict(sample(stage,'b'),approved=False)
            grade = evaluate(stage,evidence,rule,candidate=True)
            self.assertEqual(grade.pop('draft_issues'),[])
            self.assertEqual(grade,evaluate(stage,evidence,rule))
            self.assertFalse(grade['passed'])
            self.assertEqual(grade['mask'],7)
            rule['criteria'][3]['keywords'] = ['审批']
            blocked = evaluate(stage,evidence,rule,candidate=True)
            self.assertTrue(blocked['draft_issues'])
            self.assertFalse(evidence['approved'])
            rule['threshold'] = blocked['score']
            self.assertEqual(evaluate(stage,evidence,rule,candidate=True)['draft_issues'],[])
            self.assertTrue(evaluate(stage,dict(evidence,preview=False),rule,candidate=True)['draft_issues'])
        with self.assertRaises(ValueError):
            evaluate(7,sample(7,'c'),candidate=True)

    def test_typescript_computes_all_masks_and_rejects_cross_scope(self):
        program = """
        const esbuild = require('esbuild')
        const assert = require('node:assert/strict')
        const cases = JSON.parse(require('node:fs').readFileSync(0,'utf8'))
        for(const {source,scope,weights,threshold,name} of cases){
          const js = esbuild.transformSync(source, {loader:'ts'}).code
          const evaluate = new Function(js + '\\nreturn evaluate;')()
          function values(output) {
            const scores = evaluate({observation:{output}}).scores
            assert(scores.every(s=>s.name.startsWith(name+' ')))
            return scores.map(s=>s.value)
          }
          for(let mask=0;mask<16;mask++){
            const score = weights.reduce((sum,w,i)=>sum+((mask>>i)&1)*w,0)
            const input = 'bfq:'+scope+':'+score+':'+mask+':'+weights.join(',')+':'+threshold+':0'
            assert.deepEqual(values(input),[score,true,score>=threshold])
          }
          const prefix='bfq:'+scope+':'
          assert.deepEqual(values(prefix+'90:7:20,30,40,10:90:34'),[90,true,true])
          assert.deepEqual(values(prefix+'89:7:20,30,40,10:90:34'),[90,false,false])
          for(const bad of [null, {}, 'bfq:1:100:15','bfq:'+(scope[0]==='b'?'c':'b')+scope.slice(1)+':100:15:25,25,25,25:90:2',
            'bfq:'+scope[0]+':'+((Number(scope[2])+1)%9)+':100:15:25,25,25,25:90:2',
            ...['100:15:25,25,25,24:90:2','100:15:0,20,30,50:90:2','100:15:25,25,25,25:0:2',
                '100:15:25,25,25,25:90:-1','100:15:25,25,25,25:90:9007199254740992',
                '100:16:25,25,25,25:90:1','100:15:25,25,25,25:90:2\\n'].map(row=>prefix+row)]){
            assert.deepEqual(values(bad),[false])
          }
        }
        console.log(cases.length)
        """
        cases = [dict(source=rubrics.evaluator(i,p),scope=f'{p}:{i}',name=f'BuildFlow {p} {rubrics.STAGES[i]}',
                      **rubrics.backup(i,p)) for p in 'bc' for i in range(9)]
        result = subprocess.check_output(['node','-e',program],input=json.dumps(cases),cwd=ROOT,text=True)
        self.assertEqual(result.strip(),'18')
