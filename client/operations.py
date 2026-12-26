"""Maintenance for an explicitly selected BuildFlow execution only."""
import argparse, json, os, pathlib, re, subprocess, sys, uuid
from flow import runtime

SOURCES=('setup','requirements','prototype','design','cases','implementation','validation','deployment','archive')

def evidence(client,run,stage,revision,name,apply=False):
    client.session(run,flush=True)
    if stage not in range(9) or not re.fullmatch('[a-f0-9]{7,40}',revision):raise ValueError('Expected stage and Git revision')
    root=client.folder.parent.resolve()
    path=pathlib.PurePosixPath(name)
    if path.is_absolute() or '..' in path.parts or any(s.startswith('.') for s in path.parts) or not path.parts:
        raise ValueError('Expected relative tracked evidence')
    def git(*args):
        return subprocess.check_output(['git','-C',str(root),*args],stderr=subprocess.DEVNULL,text=True).strip()
    if pathlib.Path(git('rev-parse','--show-toplevel')).resolve()!=root:raise ValueError('Project mismatch')
    sha=git('rev-parse','--verify',revision+'^{commit}')
    git('merge-base','--is-ancestor',sha,'HEAD')
    obj=sha+':'+str(path)
    if git('cat-file','-t',obj)!='blob' or int(git('cat-file','-s',obj))<=0:raise ValueError('Not a document or file')
    if git('ls-tree',sha,'--',str(path)).split()[0] not in ('100644','100755'):raise ValueError('Not a regular file')
    p=dict(kind='evidence',stage=stage,attempt=1,source=SOURCES[stage],revision=sha,committed=int(git('show','-s','--format=%ct',sha))*1000)
    if apply and client.append(run,p):client.kick(run)
    return p

def collect(client,run,stream,invocation):
    total=None
    for index,line in enumerate(stream):
        try:obj=json.loads(line)
        except (ValueError,UnicodeError):continue
        if not isinstance(obj,dict) or obj.get('type')!='turn.completed' or not isinstance(obj.get('usage'),dict):continue
        total=client.observe_usage(run,obj['usage'],invocation+'-'+str(index))
        client.kick(run)
    return total

def meter(client,run,turn,stream):
    """Read only the selected app-server turn. 'total' identifies updates, never bill it."""
    client.session(run)
    if not isinstance(turn,str) or not turn.strip():raise ValueError('Missing turn')
    result=None
    for line in stream:
        try:obj=json.loads(line)
        except (ValueError,UnicodeError):continue
        if not isinstance(obj,dict) or obj.get('method')!='thread/tokenUsage/updated':continue
        p=obj.get('params')
        if not isinstance(p,dict) or p.get('threadId')!=client.thread or p.get('turnId')!=turn:continue
        sample=p.get('tokenUsage')
        if not isinstance(sample,dict):continue
        last,total=sample.get('last'),sample.get('total')
        if not isinstance(last,dict) or not isinstance(total,dict):continue
        counters=[pair.get(k) for pair in (last,total) for k in ('inputTokens','outputTokens')]
        if any(type(n)!=int or not 0<=n<2**40 for n in counters):continue
        if counters[0]>counters[2] or counters[1]>counters[3]:continue
        key=json.dumps([turn,*counters[2:]])
        result=client.observe_usage(run,dict(input_tokens=counters[0],output_tokens=counters[1]),key,source='host')
        client.kick(run)
    return result

def execute(client,run):
    # Dedicated child only. No transcript files or parent conversation input.
    client.session(run)
    event=client.latest(run)
    if not event or event['payload']['state']!='running':raise ValueError('Stage is not running')
    env={k:v for k,v in os.environ.items() if not k.startswith(('BF_','LANGFUSE_','OAI_SITES_','CODEX_THREAD_ID'))}
    process=subprocess.Popen(['codex','exec','--json','--ephemeral','--ignore-user-config','--sandbox','read-only','--skip-git-repo-check','-'],
                             cwd=client.folder.parent,stdout=subprocess.PIPE,env=env)
    def lines():
        for line in process.stdout:
            try:obj=json.loads(line)
            except ValueError:continue
            if isinstance(obj,dict) and obj.get('type')=='item.completed' and (obj.get('item') or {}).get('type')=='agent_message':
                print(obj['item']['text'])
            yield line
    try:collect(client,run,lines(),uuid.uuid4().hex)
    finally:
        process.stdout.close()
        rc=process.wait()
    if rc:raise SystemExit(rc)

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--root',type=pathlib.Path,default=pathlib.Path.cwd())
    p.add_argument('--project',default='BuildFlow')
    sub=p.add_subparsers(dest='command',required=True)
    for action in ['backfill','retry','exec']:
        cmd=sub.add_parser(action)
        cmd.add_argument('run')
        if action=='backfill':
            cmd.add_argument('stage',type=int,choices=range(9))
            cmd.add_argument('revision')
            cmd.add_argument('file')
            cmd.add_argument('--apply',action='store_true')
    a=p.parse_args()
    client=runtime(a.root,project=a.project)
    if a.command=='backfill':print(json.dumps(evidence(client,a.run,a.stage,a.revision,a.file,a.apply)))
    if a.command=='retry':
        client.kick(a.run)
        print(json.dumps({'pending':client.flush(a.run)}))
    if a.command=='exec':execute(client,a.run)
