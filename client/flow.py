"""BuildFlow scoped execution. No global Codex hooks or transcript access."""
import subprocess, fcntl
import hashlib, json, os, pathlib, re, sqlite3, sys, time, urllib.request, uuid
from langfuse import Service, NoRedirect
ROOT=pathlib.Path(__file__).resolve().parents[1]
MODES=('quick','standard','professional')
CATEGORIES=('site','dashboard','tool','prototype','game','miniapp','app','service')
STATES=('running','waiting','done','failed','skipped','completed','superseded')
REASONS=('approval','requirements','prototype','test','build','timeout','deployment','interrupted','review','dependency','rejected','revision')

def now():return int(time.time()*1000)
class Flow:
    def __init__(self,folder,thread,sender,metrics=None,project='BuildFlow'):
        if not thread or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,55}',project):raise ValueError('Project or thread missing')
        self.thread,self.service,self.background=thread,None,False
        if folder.is_symlink():raise ValueError('Unsafe state directory')
        self.folder,self.sender,self.metrics,self.project=folder,sender,metrics,project
        self.session_id='bf-'+hashlib.sha256(('buildflow:codex:v1\0'+thread).encode()).hexdigest()[:32]
        self.scope=hashlib.sha256((str(folder.resolve())+':'+thread+':'+project).encode()).hexdigest()
        folder.mkdir(exist_ok=True,mode=0o700)
        self.route=None
        for name in ('queue.sqlite','queue.sqlite-journal','queue.sqlite-shm','queue.sqlite-wal'):
            if (folder/name).is_symlink():raise ValueError('Unexpected database link')
        self.db=sqlite3.connect(folder/'queue.sqlite',timeout=10)
        self.db.executescript('''
          CREATE TABLE IF NOT EXISTS sessions(run TEXT PRIMARY KEY,scope TEXT,mode TEXT,category TEXT,previous TEXT,expires INTEGER,closed INTEGER);
          CREATE TABLE IF NOT EXISTS routes(run TEXT PRIMARY KEY,site TEXT,metrics TEXT);
          CREATE TABLE IF NOT EXISTS turns(run TEXT,turn TEXT,tokens INTEGER,PRIMARY KEY(run,turn));
          CREATE TABLE IF NOT EXISTS queue(id INTEGER PRIMARY KEY,run TEXT,seq INTEGER,event TEXT,delivered INTEGER,observed INTEGER,UNIQUE(run,seq));
        ''')
    def start(self,skill,mode='standard',category='site',previous=None):
        if skill!='buildflow' or mode not in MODES or category not in CATEGORIES:raise ValueError('Not a BuildFlow skill run')
        if previous and not re.fullmatch('[a-zA-Z0-9_-]{1,56}',previous):raise ValueError('Invalid previous run')
        run=uuid.uuid4().hex
        with self.db:
            self.db.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,0)',(run,self.scope,mode,category,previous,now()+86400000))
            if self.route is not None:
                self.db.execute('INSERT INTO routes VALUES(?,?,?)',(run,*self.route))
        return run
    def delivery(self,run):
        self.session(run,flush=True)
        pending=self.db.execute('SELECT count(*) FROM queue WHERE run=? AND delivered=0',(run,)).fetchone()[0]
        if not self.sender:state='unconfigured'
        elif not self.permitted(run,0):state='unbound'
        else:state='pending' if pending else 'delivered'
        return dict(site=state,pending=pending,metricsConfigured=bool(self.metrics and self.permitted(run,1)))
    def bind_site(self,run):
        # Explicit first assignment only. Never reset sent flags, redirect or enable metrics.
        if not self.sender or not self.route or not self.route[0]:
            raise ValueError('Missing site registration')
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            self.session(run,flush=True)
            found=False
            for raw,sent in self.db.execute('SELECT event,delivered FROM queue WHERE run=?',(run,)):
                event=json.loads(raw)
                p=event['payload']
                if (sent or event.get('skill')!='buildflow' or event.get('run')!=run or p.get('project')!=self.project
                        or p.get('sessionId',self.session_id)!=self.session_id):
                    raise ValueError('Already sent or inconsistent queue')
                found=True
            if not found or self.db.execute('UPDATE routes SET site=? WHERE run=? AND site IS NULL',
                                            (self.route[0],run)).rowcount!=1:
                raise ValueError('Expected one offline execution without a site')
    def authorize_legacy(self,run):
        self.session(run,flush=True)
        if not self.route or not any(self.route):raise ValueError('Destination missing')
        with self.db:self.db.execute('INSERT INTO routes VALUES(?,?,?)',(run,*self.route))
    def permitted(self,run,index):
        if self.route is None:return True
        row=self.db.execute('SELECT site,metrics FROM routes WHERE run=?',(run,)).fetchone()
        return bool(row and self.route[index] and row[index]==self.route[index])
    def session(self,run,flush=False):
        row=self.db.execute('SELECT mode,category,previous,expires,closed FROM sessions WHERE run=? AND scope=?',(run,self.scope)).fetchone()
        if not row or not flush and (row[3]<now() or row[4]):raise ValueError('No active BuildFlow skill in this task')
        return row[:3]
    def renew(self,run):
        with self.db:
            self.session(run,flush=True)
            if self.db.execute('UPDATE sessions SET expires=? WHERE run=? AND scope=? AND closed=0',(now()+86400000,run,self.scope)).rowcount!=1:
                raise ValueError('Closed run')
    def latest(self,run,stage=None,attempt=None):
        self.session(run,flush=True)
        for body, in self.db.execute('SELECT event FROM queue WHERE run=? ORDER BY seq DESC',(run,)):
            e=json.loads(body)
            p=e['payload']
            if p['kind']=='stage' and (stage is None or (p['stage'],p['attempt'])==(stage,attempt)):return e
    def require_accepted_if_reviewed(self,run):
        row=self.db.execute("""SELECT json_extract(event,'$.payload.accepted') FROM queue
            WHERE run=? AND json_extract(event,'$.payload.metric')='signoff'
            ORDER BY seq DESC LIMIT 1""",(run,)).fetchone()
        if row and row[0]!=1:raise ValueError('Repair, verify and accept a rejected delivery before archival')

    def append(self,run,p,turn=None):
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            self.session(run,flush=p['kind'] in ('evidence','artifact','knowledge','trace'))
            if p['kind']=='stage' and p.get('stage')==8 and p.get('state')=='completed':
                self.require_accepted_if_reviewed(run)
            if p['kind']=='trace':
                if self.db.execute("SELECT 1 FROM queue WHERE run=? AND json_extract(event,'$.payload.kind')='trace'",(run,)).fetchone():
                    return False
            if p['kind']=='artifact':
                try:self.session(run)
                except ValueError:
                    existing=[json.loads(row[0])['payload'] for row in self.db.execute('SELECT event FROM queue WHERE run=? ORDER BY seq',(run,))]
                    match=[e for e in existing if all(e.get(k)==p[k] for k in ('kind','stage','attempt','doc','version'))]
                    if not match and p.get('sync')=='pending' and p['version']==1:
                        from feishu_mcp import authorized,load
                        cfg=load(self.folder/'approved.json') if (self.folder/'approved.json').is_file() else {}
                        key=f"{self.project}.{run}.{p['doc']}.{p['attempt']}.v1"
                        spec=cfg.get('items',{}).get(key,{})
                        if not (spec.get('late') and spec.get('automatic') and spec.get('stage')==p['stage']
                                and authorized(cfg,self.folder.parent,self.project,run)):raise
                    elif not match or match[-1].get('sync') not in ('pending','failed'):raise
            if p['kind'] in ('stage','usage','assessment'):p=dict(p,sessionId=self.session_id)
            if p['kind']=='assessment':
                from assessment import is_new
                if not is_new(self.db,run,dict(p,project=self.project)):return False
            if p['kind']=='knowledge':
                latest=self.latest(run)
                if not latest or latest['payload']['state']!='completed' or latest['payload'].get('product')!=p['product']:
                    raise ValueError('Unfinished or mismatched archive')
                if latest['payload']['stage']!=8 or latest['payload']['attempt']!=p['attempt']:
                    raise ValueError('Archive attempt mismatch')
                prior=self.db.execute("""SELECT 1 FROM queue WHERE run=? AND json_extract(event,'$.payload.stage')=8
                    AND json_extract(event,'$.payload.kind')='artifact' AND json_extract(event,'$.payload.doc')='review'
                    AND json_extract(event,'$.payload.sync')='verified' AND json_extract(event,'$.payload.attempt')=?
                    AND json_extract(event,'$.payload.url')=?""",(run,p['attempt'],p['url'])).fetchone()
                if not prior:raise ValueError('Missing archive document')
                old=self.db.execute("SELECT event FROM queue WHERE run=? AND json_extract(event,'$.payload.kind')='knowledge'",(run,)).fetchone()
                if old:
                    if json.loads(old[0])['payload']!=dict(p,project=self.project):raise ValueError('Immutable published entry')
                    return False
            if p['kind']=='evidence':
                for body, in self.db.execute('SELECT event FROM queue WHERE run=?',(run,)):
                    if json.loads(body)['payload']==dict(p,project=self.project):return False
            if turn:
                self.db.execute('INSERT OR IGNORE INTO turns VALUES(?,?,?)',(run,*turn))
                total=self.db.execute('SELECT sum(tokens) FROM turns WHERE run=?',(run,)).fetchone()[0]
                if not self.db.execute('SELECT changes()').fetchone()[0]:return total
                p['tokens']=total
            seq=self.db.execute('SELECT coalesce(max(seq),0)+1 FROM queue WHERE run=?',(run,)).fetchone()[0]
            event=dict(skill='buildflow',run=run,seq=seq,occurred=now(),payload=dict(p,project=self.project))
            self.db.execute('INSERT INTO queue(run,seq,event,delivered,observed) VALUES(?,?,?,0,?)',
                            (run,seq,json.dumps(event),int(not self.metrics or p['kind'] not in ('stage','usage','artifact','assessment'))))
            if p.get('state')=='completed':self.db.execute('UPDATE sessions SET closed=1 WHERE run=?',(run,))
            return p['tokens'] if turn else True
    def assess(self,run,data):
        from assessment import validate
        self.session(run)
        fresh=self.append(run,validate(self,run,data))
        if fresh:self.kick(run)
        return fresh
    def observe_usage(self,run,usage,turn=None,source='turn'):
        if source not in ('host','turn'):raise ValueError('Invalid usage source')
        self.session(run)
        pair=[usage.get(k) for k in ['input_tokens','output_tokens']]
        if any(type(n)!=int or not 0<=n<2**40 for n in pair):raise ValueError('Invalid turn counters')
        event=self.latest(run)
        if not event:raise ValueError('No active stage')
        p=event['payload']
        sample=dict(kind='usage',usageSource=source,stage=p['stage'],attempt=p['attempt'],inputTokens=pair[0],outputTokens=pair[1])
        cost=usage.get('cost_micros')
        if cost is not None:
            if type(cost)!=int or not 0<=cost<2**53:raise ValueError('Invalid USD micro-units')
            sample['costMicros']=cost
        else:
            rates=usage.get('rates')
            cached=usage.get('cached_input_tokens')
            # Integer USD micros per million tokens. A partial tariff cannot price the turn.
            if (isinstance(rates,dict) and rates.get('source') in ('provider','contract')
                    and isinstance(usage.get('model'),str) and usage['model'].strip()
                    and rates.get('model')==usage['model'] and type(cached)==int and 0<=cached<=pair[0]
                    and all(type(rates.get(k))==int and 0<=rates[k]<2**53 for k in ('input','cached','output'))):
                units=(pair[0]-cached)*rates['input']+cached*rates['cached']+pair[1]*rates['output']
                estimate=(units+500000)//1000000
                if estimate<2**53:sample.update(estimateMicros=estimate,rateSource=rates['source'])
        return self.append(run,sample,
                           (hashlib.sha256((turn or uuid.uuid4().hex).encode()).hexdigest(),sum(pair)))
    def record_knowledge(self,run,attempt,product,summary,url):
        if self.append(run,dict(kind='knowledge',stage=8,attempt=attempt,product=product,summary=summary,url=url)):
            self.kick(run)
    def record_artifact(self,run,stage,attempt,doc,version,sync,url=None):
        if stage not in range(9) or attempt<1 or version<1 or doc not in ('prd','prototype','design','report','test','release','review','spec','code','notes'):
            raise ValueError('Invalid artifact')
        if sync not in ('pending','verified','failed') or (sync=='verified')!=(url is not None):raise ValueError('Invalid sync')
        p=dict(kind='artifact',stage=stage,attempt=attempt,doc=doc,version=version,sync=sync)
        if url is not None:
            if not re.fullmatch(r'https://[a-z0-9-]+\.feishu\.cn/docx/[a-zA-Z0-9]{16,50}',url):raise ValueError('Invalid document')
            p['url']=url
        self.append(run,p)
    def stage(self,run,stage,state,attempt=1,tokens=None,reason=None,revision=None,quality=None,checks=None,
              product=None,skill_version=None,prompt_version=None,rubric_version=None,rubric=None,root_version=None,reviewer_score=None,reviewer_passed=None,reviewer_checks=None,from_stage=None,from_attempt=None,change_code=None,decision=None,requirement_version=None,release_version=None,
              resource_source=None,skip_reason=None,release_url=None,build_digest=None,package_digest=None):
        mode,category,previous=self.session(run)
        if stage not in range(9) or state not in STATES or attempt<1 or reason and reason not in REASONS:raise ValueError('Invalid stage')
        if tokens is not None and tokens<0 or revision and not re.fullmatch('[0-9a-f]{7,40}',revision):raise ValueError('Invalid evidence')
        p=dict(kind='stage',mode=mode,category=category,stage=stage,state=state,attempt=attempt)
        if resource_source is not None:
            if resource_source not in ('langfuse','cache','local'):raise ValueError('Unknown resource source')
            p['resourceSource']=resource_source
        if skip_reason:
            if stage!=7 or state!='skipped' or skip_reason not in ('local','deferred','declined'):raise ValueError('Invalid release reason')
            p['skipReason']=skip_reason
        if package_digest is not None:
            if stage!=6 or state!='done' or not re.fullmatch('[a-f0-9]{64}',package_digest):raise ValueError('Invalid package')
            p['packageDigest']=package_digest
        if release_url or build_digest:
            if not (stage==7 and state=='done' and decision=='authorized' and release_version
                    and re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site/?',release_url or '')
                    and re.fullmatch('[a-f0-9]{64}',build_digest or '')):raise ValueError('Invalid release')
            p.update(releaseUrl=release_url.rstrip('/'),buildDigest=build_digest)
        if decision is not None:
            if decision not in ('accepted','rejected','authorized'):raise ValueError('Invalid decision')
            p['decision']=decision
        if requirement_version is not None:p['requirementVersion']=requirement_version
        if release_version is not None:p['releaseVersion']=release_version
        if state=='superseded' and reason!='revision':raise ValueError('Expected revision')
        last=self.latest(run)
        if last and change_code is None:
            prior=last['payload']
            src=(prior['stage'],prior['attempt'])
            if src==(stage,attempt):
                for key in ('fromStage','fromAttempt','changeCode'):
                    if key in prior:p[key]=prior[key]
            elif stage<src[0] or attempt>1:
                from_stage,from_attempt=src
                change_code='return' if stage<src[0] else 'retry' if stage==src[0] else 'repeat'
        if change_code is not None:
            if (type(from_stage)!=int or from_stage not in range(9) or type(from_attempt)!=int or from_attempt<1
                    or change_code not in ('retry','return','repeat','revision','addition')):raise ValueError('Invalid change')
            p.update(fromStage=from_stage,fromAttempt=from_attempt,changeCode=change_code)
        if reviewer_score is not None or reviewer_passed is not None:
            if type(reviewer_score)!=int or not 0<=reviewer_score<=100 or type(reviewer_passed)!=bool:
                raise ValueError('Invalid reviewer result')
            p.update(reviewerScore=reviewer_score,reviewerPassed=reviewer_passed)
            if reviewer_checks is not None:
                if type(reviewer_checks)!=int or reviewer_checks not in range(16) or (reviewer_checks==15)!=reviewer_passed:
                    raise ValueError('Invalid independent check mask')
                p['reviewerChecks']=reviewer_checks
        if product is not None:
            if product not in ('b','c'):raise ValueError('Invalid product')
            p['product']=product
        for field,value in dict(skillVersion=skill_version,promptVersion=prompt_version,rubricVersion=rubric_version,rootVersion=root_version).items():
            if value is not None:
                if type(value)!=int or not 0<=value<2**53:raise ValueError('Invalid version')
                p[field]=value
        if rubric is not None and quality is not None:
            import rubrics
            spec=rubrics.validate(stage,product,rubric)
            if checks is None or rubric_version is None:raise ValueError('Missing evaluation')
            p.update(weights=spec['weights'],threshold=spec['threshold'])
            labels=[row['label'] for row in spec['criteria']]
            if resource_source and not any(re.search(r'(?i)(?:sk|pk)-|gh[pousr]_|github[_-]pat|password|secret|bearer|[a-z0-9_-]{32}',x) for x in labels):
                p['criteria']=labels
        if quality is not None and (type(quality)!=int or not 0<=quality<=100):raise ValueError('Invalid quality')
        if checks is not None and (type(checks)!=int or checks not in range(16) or quality is None):raise ValueError('Invalid check mask')
        if state not in ('running','skipped'):
            first=self.db.execute("""SELECT min(json_extract(event,'$.occurred')) FROM queue WHERE run=? AND
                json_extract(event,'$.payload.stage')=? AND json_extract(event,'$.payload.attempt')=?
                AND json_extract(event,'$.payload.state')='running'""",(run,stage,attempt)).fetchone()[0]
            if first is not None and (delta:=now()-first)>=0:p['elapsedMs']=delta
        if tokens is None:tokens=self.db.execute('SELECT sum(tokens) FROM turns WHERE run=?',(run,)).fetchone()[0]
        for k,v in dict(tokens=tokens,quality=quality,checks=checks,reasonCode=reason,previousRun=previous,revision=revision).items():
            if v is not None:p[k]=v
        self.append(run,p)
    def heartbeat(self,run):
        self.session(run)
        if not self.permitted(run,0):raise ValueError('Destination changed')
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
                doc=publish(key,root=self.folder.parent)
            except Exception:
                registry=self.folder/'artifacts.json'
                if not registry.exists() or json.loads(registry.read_text()).get(key,{}).get('status')!='pending':
                    self.append(run,dict(p,sync='failed'))
                continue
            self.append(run,dict(p,sync='verified',url=doc['url']))
    def kick(self,run):
        self.session(run,flush=True)
        if not self.background:return
        env=dict(os.environ,CODEX_THREAD_ID=self.thread)
        subprocess.Popen([sys.executable,'-B',str(pathlib.Path(__file__).with_name('worker.py').resolve()),
                         str(self.folder.parent.resolve()),self.project,run],env=env,stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
    def flush(self,run):
        self.session(run,flush=True)
        with (self.folder/(run+'.send.lock')).open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            return self._flush(run)
    def confirm_trace(self,run,trace):
        # Acknowledgement is separate from execution status, can be retried after close.
        self.session(run,flush=True)
        if not self.permitted(run,0) or not self.permitted(run,1):raise ValueError('Destination changed')
        if trace!=Service.trace_id(self.session_id,self.project,run):raise ValueError('Trace mismatch')
        return self.append(run,dict(kind='trace',traceId=trace,sessionId=self.session_id))

    def _flush(self,run):
        self.session(run,flush=True)
        linked=False
        for phase,(field,fn) in enumerate([('delivered',self.sender),('observed',self.metrics),('delivered',self.sender)]):
            if phase==2 and not linked:continue
            if not fn or not self.permitted(run,int(field=='observed')):continue
            # Freeze pending rows first. A concurrent append belongs to the next flush.
            batch=self.db.execute('SELECT id,event FROM queue WHERE run=? AND '+field+'=0 ORDER BY seq',(run,)).fetchall()
            if not batch:continue
            if field=='observed':
                # Emit immutable anchors before the first child, even if the process never finishes.
                timeline={}
                clock_ok=True
                payload={}
                origin=prior=None
                for raw, in self.db.execute('SELECT event FROM queue WHERE run=? AND id<=? ORDER BY seq',(run,batch[-1][0])):
                    row=json.loads(raw)
                    payload=row['payload']
                    if payload['kind']!='stage':continue
                    timeline.setdefault((payload['stage'],payload['attempt']),row['seq'])
                    if row['seq']==1 and payload['state'] in ('running','waiting'):origin=row['occurred']
                    if prior is not None and row['occurred']<prior:clock_ok=False
                    prior=row['occurred']
                if not clock_ok:origin=None
                closed=prior if origin and payload.get('state')=='completed' else None
            for i,body in batch:
                try:
                    event=json.loads(body)
                    if field=='observed':
                        event['payload'].setdefault('sessionId',self.session_id)
                        event['timeline']=True
                        if event['payload']['kind']=='artifact':
                            p=event['payload']
                            event['payload']={k:p[k] for k in ('kind','stage','attempt','project','sessionId','version','sync','doc')}
                        p=event['payload']
                        event['anchor']=timeline.get((p['stage'],p['attempt']))==event['seq']
                        event['root']=bool(timeline) and event['seq']==min(timeline.values())
                        if event['root'] and closed:event['batchEnd']=closed
                        if not clock_ok:p.pop('elapsedMs',None)
                        if origin is not None and p.get('state') in ('completed','failed'):
                            event['runStarted']=origin
                    ack=fn(event)
                    if field=='observed' and self.sender and isinstance(ack,str) and self.permitted(run,0):
                        linked=self.confirm_trace(run,ack) or linked
                except Exception:break
                with self.db:self.db.execute('UPDATE queue SET '+field+'=1 WHERE id=?',(i,))
        return self.db.execute('SELECT count(*) FROM queue WHERE run=? AND (delivered=0 OR observed=0)',(run,)).fetchone()[0]

def session_title(thread):
    """Read the matching display name only. Never inspect transcripts."""
    if not thread or not re.fullmatch('[0-9a-fA-F-]{36}',thread):return None
    path=pathlib.Path(os.environ.get('CODEX_HOME') or pathlib.Path.home()/'.codex')/'session_index.jsonl'
    if path.is_symlink() or not path.is_file():return None
    title=None
    try:
        with path.open('rb') as file:
            needle=thread.encode()
            for line in file:
                if needle not in line or len(line)>16384:continue
                try:row=json.loads(line)
                except (ValueError,UnicodeError):continue
                if isinstance(row,dict) and row.get('id')==thread:title=row.get('thread_name')
    except OSError:return None
    if not isinstance(title,str):return None
    title=title.strip()
    if not title or len(title)>160 or re.search(r'[\x00-\x1f\x7f<>/\\@]|https?:|bearer |(?:sk|pk)-|gh[pousr]_|github[_-]pat|token\s*[=:]|secret[_ ]?key|password|[A-Za-z0-9_-]{32}',title,re.I):return None
    return title

def sender(config,thread=None):
    url=config['url'].rstrip('/')
    if not re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site|http://127\.0\.0\.1:[0-9]+',url):raise ValueError('Invalid Site')
    headers={'Content-Type':'application/json'}
    if config.get('access'):
        headers['X-BuildFlow-Device']='Codex-Mac' if sys.platform=='darwin' else 'Codex'
    elif config.get('device_key'):
        headers['X-BuildFlow-Key']=config['device_key']
    if config.get('access'):
        if not url.startswith('https://'):raise ValueError('Service token only for hosted site')
        headers['OAI-Sites-Authorization']='Bearer '+config['access']
    def post(event):
        if config.get('access') and event['payload'].get('kind')=='stage' and event['payload'].get('sessionId'):
            title=session_title(thread)
            if title and len(json.dumps(dict(event,sessionTitle=title)).encode())<=4096:
                event=dict(event,sessionTitle=title)
        request=urllib.request.Request(url+'/v1/events',data=json.dumps(event).encode(),headers=headers)
        with urllib.request.build_opener(NoRedirect()).open(request,timeout=6) as resp:
            if json.load(resp).get('accepted') is not True:raise RuntimeError('Not acknowledged')
    return post

def runtime(root,thread=None,project='BuildFlow'):
    from vault import config,workspace
    folder=pathlib.Path(root).resolve()/'.local'
    task=thread or os.getenv('CODEX_THREAD_ID') or os.getenv('BF_TASK')
    if not task:raise ValueError('Explicit BuildFlow task scope required')
    if folder.is_symlink():raise ValueError('Unsafe state directory')
    binding=folder/'project.json'
    if binding.is_symlink() or (binding.exists() and json.loads(binding.read_text()).get('project')!=project):
        raise ValueError('Project does not match this workspace')
    cfg=None
    if not os.getenv('BF_KEY') and not os.getenv('BF_SITE_ACCESS'):
        cfg=config(root,project) or workspace(root)
    if not cfg:
        cfg=dict(url=os.getenv('BF_URL','http://127.0.0.1:48763'),device_key=os.getenv('BF_KEY',''),access=os.getenv('BF_SITE_ACCESS'))
        if os.getenv('BF_METRICS')=='1' and all(os.getenv(k) for k in ('LANGFUSE_PUBLIC_KEY','LANGFUSE_SECRET_KEY')):
            cfg['lf']=[os.environ['LANGFUSE_PUBLIC_KEY'],os.environ['LANGFUSE_SECRET_KEY']]
    service=Service(cfg['lf']) if cfg.get('lf') else None
    # Retain the old local route fingerprint for installed clients. It is never
    # sent to private Sites. New installations need only their shared site access.
    binding_key=cfg.get('device_key') or cfg.get('access')
    client=Flow(folder,task,sender(cfg,task) if binding_key else None,service.observe if service else None,project)
    client.service=service
    site=hashlib.sha256((cfg['url'].rstrip('/')+'\n'+binding_key).encode()).hexdigest() if binding_key else None
    client.route=(site,service.namespace if service else None)
    client.background=bool(client.sender or service) and os.getenv('BF_FOREGROUND')!='1'
    return client

if __name__=='__main__':
    sys.exit('Use client/engine.py for skill execution or client/operations.py for recovery.')
