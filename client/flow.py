"""BuildFlow scoped execution. No global Codex hooks or transcript access."""
import argparse, hashlib, json, os, pathlib, re, sqlite3, sys, time, urllib.request, uuid
from langfuse import Service, NoRedirect
ROOT=pathlib.Path(__file__).resolve().parents[1]
MODES=('quick','standard','professional')
CATEGORIES=('site','dashboard','tool','prototype','game','miniapp','app','service')
STATES=('running','waiting','done','failed','skipped','completed')
REASONS=('approval','requirements','prototype','test','build','timeout','deployment','interrupted','review','dependency')

def now():return int(time.time()*1000)
class Flow:
    def __init__(self,folder,thread,sender,metrics=None,project='BuildFlow'):
        if not thread or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,55}',project):raise ValueError('Project or thread missing')
        self.folder,self.sender,self.metrics,self.project=folder,sender,metrics,project
        self.scope=hashlib.sha256((str(folder.resolve())+':'+thread+':'+project).encode()).hexdigest()
        folder.mkdir(exist_ok=True,mode=0o700)
        self.db=sqlite3.connect(folder/'queue.sqlite',timeout=10)
        self.db.executescript('''
          CREATE TABLE IF NOT EXISTS sessions(run TEXT PRIMARY KEY,scope TEXT,mode TEXT,category TEXT,previous TEXT,expires INTEGER,closed INTEGER);
          CREATE TABLE IF NOT EXISTS queue(id INTEGER PRIMARY KEY,run TEXT,seq INTEGER,event TEXT,delivered INTEGER,observed INTEGER,UNIQUE(run,seq));
        ''')
    def start(self,skill,mode='standard',category='site',previous=None):
        if skill!='buildflow' or mode not in MODES or category not in CATEGORIES:raise ValueError('Not a BuildFlow skill run')
        if previous and not re.fullmatch('[a-zA-Z0-9_-]{1,56}',previous):raise ValueError('Invalid previous run')
        run=uuid.uuid4().hex
        with self.db:
            self.db.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,0)',(run,self.scope,mode,category,previous,now()+86400000))
        return run
    def session(self,run,flush=False):
        row=self.db.execute('SELECT mode,category,previous,expires,closed FROM sessions WHERE run=? AND scope=?',(run,self.scope)).fetchone()
        if not row or not flush and (row[3]<now() or row[4]):raise ValueError('No active BuildFlow skill in this task')
        return row[:3]
    def append(self,run,p):
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            self.session(run)
            seq=self.db.execute('SELECT coalesce(max(seq),0)+1 FROM queue WHERE run=?',(run,)).fetchone()[0]
            event=dict(skill='buildflow',run=run,seq=seq,occurred=now(),payload=dict(p,project=self.project))
            self.db.execute('INSERT INTO queue(run,seq,event,delivered,observed) VALUES(?,?,?,0,?)',
                            (run,seq,json.dumps(event),int(not self.metrics or p['kind']!='stage')))
            if p.get('state')=='completed':self.db.execute('UPDATE sessions SET closed=1 WHERE run=?',(run,))
    def stage(self,run,stage,state,attempt=1,tokens=None,reason=None,revision=None):
        mode,category,previous=self.session(run)
        if stage not in range(9) or state not in STATES or attempt<1 or reason and reason not in REASONS:raise ValueError('Invalid stage')
        if tokens is not None and tokens<0 or revision and not re.fullmatch('[0-9a-f]{7,40}',revision):raise ValueError('Invalid evidence')
        p=dict(kind='stage',mode=mode,category=category,stage=stage,state=state,attempt=attempt)
        for k,v in dict(tokens=tokens,reasonCode=reason,previousRun=previous,revision=revision).items():
            if v is not None:p[k]=v
        self.append(run,p)
    def heartbeat(self,run):
        self.session(run)
        self.sender(dict(skill='buildflow',run='@heartbeat',seq=time.time_ns()//1000,occurred=now(),payload=dict(project=self.project,kind='heartbeat')))
    def archive(self,run,stage,attempt):
        from feishu_mcp import publish
        cfg=self.folder/'approved.json'
        if not cfg.is_file():return
        for key,spec in json.loads(cfg.read_text())['items'].items():
            parts=key.split('.')
            if len(parts)!=5 or parts[:2]!=[self.project,run] or spec['stage']!=stage or parts[3]!=str(attempt):continue
            p=dict(kind='artifact',stage=stage,attempt=attempt,doc=parts[2].lower(),version=int(parts[4].removeprefix('v')))
            self.append(run,dict(p,sync='pending'))
            try:
                doc=publish(key)
            except Exception:
                self.append(run,dict(p,sync='failed'))
                continue
            self.append(run,dict(p,sync='verified',url=doc['url']))
    def flush(self,run):
        self.session(run,flush=True)
        for field,fn in [('delivered',self.sender),('observed',self.metrics)]:
            if not fn:continue
            for i,body in self.db.execute('SELECT id,event FROM queue WHERE run=? AND '+field+'=0 ORDER BY seq',(run,)).fetchall():
                try:fn(json.loads(body))
                except Exception:break
                with self.db:self.db.execute('UPDATE queue SET '+field+'=1 WHERE id=?',(i,))
        return self.db.execute('SELECT count(*) FROM queue WHERE run=? AND (delivered=0 OR observed=0)',(run,)).fetchone()[0]

def sender(config):
    url=config['url'].rstrip('/')
    if not re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site|http://127\.0\.0\.1:[0-9]+',url):raise ValueError('Invalid Site')
    headers={'Content-Type':'application/json','X-BuildFlow-Key':config['device_key']}
    if config.get('access'):
        if not url.startswith('https://'):raise ValueError('Service token only for hosted site')
        headers['OAI-Sites-Authorization']='Bearer '+config['access']
    def post(event):
        request=urllib.request.Request(url+'/v1/events',data=json.dumps(event).encode(),headers=headers)
        with urllib.request.build_opener(NoRedirect()).open(request,timeout=6) as resp:
            if json.load(resp).get('accepted') is not True:raise RuntimeError('Not acknowledged')
    return post

def main():
    parser=argparse.ArgumentParser()
    commands=parser.add_subparsers(dest='action',required=True)
    new=commands.add_parser('start')
    new.add_argument('--skill',choices=['buildflow'],required=True)
    new.add_argument('--mode',choices=MODES,default='standard')
    new.add_argument('--category',choices=CATEGORIES,default='site')
    new.add_argument('--previous')
    for name in ['flush','heartbeat','stage','archive']:
        cmd=commands.add_parser(name)
        cmd.add_argument('run')
        if name in ['stage','archive']:
            cmd.add_argument('stage',type=int,choices=range(9))
            cmd.add_argument('--attempt',type=int,default=1)
        if name=='stage':
            cmd.add_argument('state',choices=STATES)
            cmd.add_argument('--reason',choices=REASONS)
            cmd.add_argument('--tokens',type=int)
            cmd.add_argument('--revision')
    a=parser.parse_args()
    if pathlib.Path.cwd().resolve()!=ROOT:parser.error('Outside personal project')
    scope=os.environ.get('CODEX_THREAD_ID') or os.environ.get('BF_TASK')
    if not scope:parser.error('Task scope required')
    cfg=dict(url=os.getenv('BF_URL','http://127.0.0.1:48763'),device_key=os.getenv('BF_KEY',''),access=os.getenv('BF_SITE_ACCESS'))
    lf=Service([os.environ['LANGFUSE_PUBLIC_KEY'],os.environ['LANGFUSE_SECRET_KEY']]) if os.getenv('BF_METRICS')=='1' and all(os.getenv(k) for k in ['LANGFUSE_PUBLIC_KEY','LANGFUSE_SECRET_KEY']) else None
    use_relay=(ROOT/'.local'/'skill.sock').is_socket() and not cfg['device_key']
    if use_relay:
        from relay import deliver, request
        client=Flow(ROOT/'.local',scope,deliver('site'),deliver('metrics'))
    else:
        client=Flow(ROOT/'.local',scope,sender(cfg),lf.observe if lf else None,os.getenv('BF_PROJECT','BuildFlow'))
    if a.action=='start':
        print(client.start(a.skill,a.mode,a.category,a.previous))
        return
    if a.action=='stage':
        if a.state=='completed':client.archive(a.run,a.stage,a.attempt)
        client.stage(a.run,a.stage,a.state,a.attempt,a.tokens,a.reason,a.revision)
        if a.state=='done':client.archive(a.run,a.stage,a.attempt)
    if a.action=='archive':client.archive(a.run,a.stage,a.attempt)
    if a.action=='heartbeat' or a.action=='stage' and a.state!='completed':
        try:
            client.session(a.run)
            if use_relay:request('heartbeat',a.run,0)
            else:client.heartbeat(a.run)
        except OSError:pass
    print(json.dumps({'pending':client.flush(a.run)}))
if __name__=='__main__':main()
