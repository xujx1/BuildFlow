"""Public OpenSpec CLI adapter for an explicitly enabled personal workspace."""
import argparse, fcntl, hashlib, json, os, re, shutil, subprocess, tempfile
from pathlib import Path

NAMES=('项目初始化','需求澄清','产品原型','技术方案','测试设计','编码实现','集成验证','站点发布','知识归档')

def safe(root,path):
    if path.resolve()!=path or not path.is_relative_to(root):raise ValueError('Unexpected link')
    return path

def save(path,body):
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False,mode='w',encoding='utf-8') as out:
        out.write(body)
    os.replace(out.name,path)

def cli(root,*args):
    env={k:os.environ[k] for k in ('PATH','HOME','TMPDIR','LANG') if k in os.environ}
    env.update(OPENSPEC_TELEMETRY='0',DO_NOT_TRACK='1',CI='1')
    result=subprocess.run(['openspec',*args],cwd=root,env=env,stdin=subprocess.DEVNULL,
                          capture_output=True,timeout=40)
    if result.returncode:raise ValueError('OpenSpec command failed: '+args[0])
    return result.stdout.decode()

def enable(root):
    state=safe(root,root/'.local')
    safe(root,root/'openspec')
    version=cli(root,'--version').strip()
    state.mkdir(mode=0o700,exist_ok=True)
    # No init --force or changes to global settings, assistant instructions or extensions.
    for folder in ['openspec','openspec/changes','openspec/specs']:
        safe(root,root/folder).mkdir(mode=0o700,exist_ok=True)
    save(state/'openspec.json',json.dumps({'root':str(root),'version':version}))
    return version

def list_specs(root,product,project=None):
    binding=safe(root,root/'.local/project.json')
    bound=json.loads(binding.read_text()).get('project') if binding.is_file() else None
    if project is not None and project!=bound:return {}
    project=bound
    if product not in ('b','c'):raise ValueError('Select a product')
    base=safe(root,root/'openspec/specs')
    return {p.parent.name:safe(root,p).read_text() for p in base.glob('bf-'+product+'-*/spec.md')
            if re.fullmatch('bf-'+product+'-[0-9a-f]{32}',p.parent.name)
            and (not project or '项目 '+project+' · '+product.upper()+' 端 · ' in safe(root,p).read_text())}

def line(text):
    return ' '.join(str(text).split())[:4096]

def sync(root,data,session_id):
    root=Path(root).resolve()
    cfg=safe(root,root/'.local/openspec.json')
    if not cfg.is_file():return {'status':'disabled'}
    if json.loads(cfg.read_text()).get('root')!=str(root):raise ValueError('Workspace mismatch')
    binding=safe(root,root/'.local/project.json')
    if binding.exists() and json.loads(binding.read_text())['project']!=data['project']:
        raise ValueError('Project mismatch')
    product=data['product']
    run=data['run']
    if product not in ('b','c') or not re.fullmatch('bf-[a-f0-9]{32}',session_id) or not re.fullmatch('[a-f0-9]{32}',run):
        raise ValueError('Invalid scope')
    cap='bf-'+product+'-'+session_id[3:]
    change='track-'+cap+'-'+run
    changes=safe(root,root/'openspec/changes')
    directory=safe(root,changes/change)
    archive=safe(root,changes/'archive')
    target=safe(root,root/'openspec/specs'/cap/'spec.md')
    guard=safe(root,root/'.local/openspec.lock')
    with guard.open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        receipt=dict(status='archived',capability=cap,change=change)
        if any(archive.glob('*-'+change)):
            if not target.is_file() or run not in target.read_text():raise ValueError('Missing specification')
            return receipt
        marker='<!-- BuildFlow '+run+' -->\n'
        if directory.exists():
            proposal=safe(root,directory/'proposal.md')
            if not proposal.is_file() or not proposal.read_text().startswith(marker):
                raise ValueError('Existing change not owned by this execution')
        spec=safe(root,directory/'specs'/cap/'spec.md')
        spec.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        title=line(data['goal'])
        steps=data['steps']
        latest={s['stage']:s for s in steps}
        final=latest.get(8,{}).get('state')=='completed'
        goal=f'项目 {data["project"]} · {product.upper()} 端 · {title}'
        tasks=['# Tasks','']
        for i,name in enumerate(NAMES):
            s=latest.get(i,{})
            state=s.get('state','pending')
            tasks.append('- ['+('x' if state in ('done','completed','skipped') else ' ')+f'] {i+1}. {name} · {state}')
        decisions=['- '+line(s['decision']) for s in steps if s.get('decision')]
        decisions.extend('- '+line(q['question'])+' → '+line(q['answer']) for q in data.get('questions',[]) if q.get('answer'))
        design=['# Design','',goal,'','## Decisions','',*decisions,'','## Evidence','']
        for s in steps:
            design.append('- '+NAMES[s['stage']]+' · '+str(s['attempt'])+' · '+s['state']+' · '+s.get('sync','—'))
        summary=line(latest.get(8,{}).get('knowledge','待归档'))
        requirement='交付 '+run
        text=('## ADDED Requirements\n\n### Requirement: '+requirement+'\n'
              'The application SHALL support the approved requirement described below.\n\n'+goal+
              '\n\n#### Scenario: 验收与复用\n- **WHEN** 用户执行约定的操作\n- **THEN** '+summary+'\n')
        files={'proposal.md':marker+'## Why\n\n'+goal+'\n\n## What Changes\n\n- '+title+
               '\n\n## Impact\n\n- Affected specs: '+cap+'\n',
               'design.md':'\n'.join(design)+'\n','tasks.md':'\n'.join(tasks)+'\n',
               str(spec.relative_to(directory)):text}
        # Refuse to replace a manually edited file. Keep human notes separately.
        fingerprints=safe(root,root/'.local'/('spec-'+run+'.json'))
        previous=json.loads(fingerprints.read_text()) if fingerprints.exists() else {}
        for name in files:
            path=safe(root,directory/name)
            if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest()!=previous.get(name):
                raise ValueError('Manual OpenSpec changes require review')
        for name,body in files.items():save(directory/name,body)
        save(fingerprints,json.dumps({k:hashlib.sha256(v.encode()).hexdigest() for k,v in files.items()}))
        if not final:return dict(receipt,status='active')
        if set(latest)!=set(range(9)) or any(latest[i]['state'] not in ('done','skipped') for i in range(8)):
            raise ValueError('Incomplete execution')
        cli(root,'validate',change,'--strict')
        cli(root,'archive',change,'-y')
        cli(root,'validate',cap,'--type','spec','--strict')
        if not target.is_file() or run not in target.read_text() or directory.exists():raise ValueError('Incomplete archive')
        return receipt

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('action',choices=['enable','disable','list'])
    p.add_argument('--root',type=Path,default=Path.cwd())
    p.add_argument('--product',choices=['b','c'])
    args=p.parse_args()
    root=args.root.resolve(strict=True)
    if args.action=='enable':print(enable(root))
    if args.action=='disable':safe(root,root/'.local/openspec.json').unlink(missing_ok=True)
    if args.action=='list':print(json.dumps(list_specs(root,args.product),ensure_ascii=False,indent=2))
