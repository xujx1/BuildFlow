"""Review packets for a separately dispatched read-only Codex reviewer. No network."""
import hashlib,json,os,re,secrets,tempfile
from pathlib import Path
from rubrics import validate

def check(condition):
    if not condition:raise ValueError('Invalid or stale independent review')

def checked(root,path):
    path=root/path
    check(path.is_relative_to(root) and path.resolve()==path)
    if path.exists():check(path.is_file() and path.stat().st_nlink==1)
    return path

def packet(root,data,step,resource,files,nonce):
    stage=step['stage']
    product=data['product']
    run=data['run']
    check(product==resource['product'] and re.fullmatch('[0-9a-f]{32}',run))
    directory=root/'.local/buildflow'/run/('%02d-%03d'%(stage,step['attempt']))
    check(files and all(checked(root,f).parent==directory for f in files))
    hashes=[hashlib.sha256(checked(root,f).read_bytes()).hexdigest() for f in files]
    check(hashes==step['seal'])
    sources=[str(checked(root,f).relative_to(root)) for f in files]
    if stage==2:
        prd=next(s for s in reversed(data['steps']) if s['stage']==1)
        folder=directory.parent/('01-%03d'%prd['attempt'])
        for name,digest in zip(['requirements.md','prototype.html','preview.png'],prd['seal']):
            f=checked(root,folder/name)
            check(hashlib.sha256(f.read_bytes()).hexdigest()==digest)
            sources.append(str(f.relative_to(root)))
            hashes.append(digest)
    evidence={k:step[k] for k in ['environment','test','red','green','regression','implementation',
              'revision','authorized','verified','audience','version','knowledge','deployment','build','scripts','review','test_command','green_command','red_command',
              'preflight','reused_from','original_case'] if k in step}
    if stage==0:evidence['has_goal']=bool(data.get('goal','').strip())
    if stage in (6,7,8):
        code = next((s for s in reversed(data['steps']) if s['stage'] == 5), {})
        if stage == 6 and 'preflight' in code:
            evidence['handoff'] = code['preflight']
        if code.get('implementation'):
            evidence['tested_implementation'] = code['implementation']
    if stage==8:
        evidence['history']=[{k:s[k] for k in ('stage','attempt','state','sync') if k in s}
                             for s in data['steps'][:-1]]
    obj=dict(nonce=nonce,run=run,stage=stage,project=data['project'],product=product,attempt=step['attempt'],
             files=sources,sha256=hashes,resource_digest=resource['digest'],source=resource['source'],
             rubric=validate(stage,product,resource['rubric']),rubric_version=resource['rubric_version'],
             evidence=evidence,awaits_user=stage in (1,2),
             response=str((directory/'review-response.json').relative_to(root)))
    obj['review_id']=hashlib.sha256(json.dumps(obj,sort_keys=True).encode()).hexdigest()
    return obj

def prepare(root,data,step,resource,files):
    obj=packet(root,data,step,resource,files,secrets.token_hex(16))
    path=checked(root,Path(obj['response']).with_name('review-request.json'))
    with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,delete=False) as tmp:
        json.dump(obj,tmp,ensure_ascii=False,indent=2)
    os.replace(tmp.name,path)
    return dict(review_id=obj['review_id'],packet=str(path.relative_to(root)))

def accept(root,data,step,resource,files,response_path):
    req=step['review_request']
    stored=json.loads(checked(root,req['packet']).read_text())
    check(isinstance(stored,dict) and isinstance(stored.get('nonce'),str))
    obj=packet(root,data,step,resource,files,stored['nonce'])
    check(obj==stored and req['review_id']==obj['review_id'])
    path=checked(root,Path(response_path))
    check(path==root/obj['response'] and path.stat().st_size<=16000)
    result=json.loads(path.read_text())
    check(type(result) is dict and set(result)=={'review_id','reviewer','checks'} and
          result['review_id']==obj['review_id'] and isinstance(result['reviewer'],str) and
          re.fullmatch('[A-Za-z0-9_-]{4,96}',result['reviewer']) and
          result['reviewer'] not in ('self','root','main',os.getenv('CODEX_THREAD_ID'),data['run']))
    rows=result['checks']
    check(type(rows) is list and len(rows)==4)
    rubric=obj['rubric']
    issues=[]
    score=0
    seen=set()
    for i,row in enumerate(rows):
        check(type(row) is dict and set(row)=={'index','passed','evidence'} and
              type(row['index']) is int and row['index']==i and type(row['passed']) is bool)
        detail=row['evidence']
        check(isinstance(detail,str) and 8<=len(detail.strip())<=800 and detail.strip() not in seen)
        seen.add(detail.strip())
        if row['passed']:score+=rubric['weights'][i]
        else:issues.append(detail.strip())
    return dict(**result,score=score,passed=not issues and score>=rubric['threshold'],issues=issues)
