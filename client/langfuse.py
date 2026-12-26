"""Publish only original BuildFlow resources, never other projects' prompts."""
import base64, datetime, hashlib, json, os, pathlib, sys, urllib.request, urllib.error, uuid
ROOT=pathlib.Path(__file__).resolve().parents[1]
SKILL=ROOT/'.agents/skills/buildflow'
HOST='https://jp.cloud.langfuse.com'
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args): return None

class Service:
    def __init__(self,pair):
        self.auth=base64.b64encode(':'.join(pair).encode()).decode()
    def call(self,path,obj=None,method=None):
        req=urllib.request.Request(HOST+'/api/public/'+path,
            headers={'Authorization':'Basic '+self.auth,'Content-Type':'application/json','x-langfuse-ingestion-version':'4'},
            data=None if obj is None else json.dumps(obj).encode(),method=method)
        try:
            with urllib.request.build_opener(NoRedirect()).open(req,timeout=12) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code==404 and obj is None:return None
            raise RuntimeError((path.split('?')[0],e.code,e.read(500).decode())) from None

    def catalog(self):
        rows=json.loads((SKILL/'resources/stages.json').read_text())
        files=[dict(path=p,content=(SKILL/p).read_text()) for p in ['SKILL.md','resources/stages.json']]
        skill=self.call('skills/buildflow?label=latest&includeContent=true')
        if not skill or {f['path']:f['content'] for f in skill['files']}!={f['path']:f['content'] for f in files}:
            skill=self.call('skills',dict(files=files,commitMessage='BuildFlow opt-in execution and artifacts'))
        skill=self.call('skills/buildflow?version='+str(skill['version'])+'&includeContent=true')
        assert {f['path']:f['content'] for f in skill['files']}=={f['path']:f['content'] for f in files}
        print('skill verified',skill['version'],flush=True)
        for key,title,prompt in rows:
            name='buildflow-'+key
            content='阶段目标：'+title+'。本轮已授权的任务：{{goal}}。已确认事项：{{decisions}}。'+prompt+'只输出可核实结论、证据与未决事项。'
            existing=self.call('v2/prompts/'+name+'?label=latest')
            if not existing or existing['prompt']!=content:
                existing=self.call('v2/prompts',dict(name=name,type='text',prompt=content,labels=['buildflow'],tags=['buildflow']))
            saved=self.call('v2/prompts/'+name+'?version='+str(existing['version']))
            assert saved['prompt']==content
            print(name,saved['version'],flush=True)
        self.evaluator()

    def find(self,endpoint,name):
        import urllib.parse
        cursor=''
        while True:
            page=self.call('v2/'+endpoint+'?limit=50'+cursor)
            for i in page['data']:
                if i['name']==name:return i
            nxt=page.get('meta',{}).get('nextCursor')
            if not nxt:return
            cursor='&cursor='+urllib.parse.quote(nxt,safe='')

    def evaluator(self):
        name='BuildFlow stage outcome'
        code=(ROOT/'client/evaluator.ts').read_text()
        ev=self.find('evaluators',name)
        if not ev:
            ev=self.call('v2/evaluators',dict(type='code',name=name,sourceCodeLanguage='TYPESCRIPT',sourceCode=code))
        check=self.call('v2/evaluators/'+ev['id'])
        assert check['name']==name and check['sourceCode']==code
        print('evaluator',check['id'],list(check),flush=True)
        rule=self.find('evaluation-rules',name)
        if not rule:
            rule=self.call('v2/evaluation-rules',{'name':name,'enabled':True,'target':'observation','sampling':1,
                'filter':[dict(type='stringOptions',column='name',operator='any of',value=['buildflow.stage.result'])],
                'evaluatorAssignments':[{'evaluatorId':ev['id']}]})
        read=self.call('v2/evaluation-rules/'+rule['id'])
        print('rule',read['id'],read['enabled'],read['filter'],flush=True)

    def observe(self,event):
        p=event['payload']
        if event.get('skill')!='buildflow' or p['kind']!='stage':return
        at=datetime.datetime.fromtimestamp(event['occurred']/1000,datetime.timezone.utc).isoformat()
        trace=hashlib.sha256((p['project']+':'+event['run']).encode()).hexdigest()[:32]
        k=str(uuid.uuid5(uuid.NAMESPACE_URL,trace+':'+str(event['seq'])))
        md={field:p[field] for field in ('stage','attempt','mode','tokens','reasonCode') if field in p}
        name='buildflow.stage.result' if p['state'] in ('failed','done','completed') else 'buildflow.stage.transition'
        def attr(key,value):
            return dict(key=key,value=dict(stringValue=str(value)))
        attrs=[attr('langfuse.trace.name','BuildFlow'),attr('langfuse.observation.type','span'),
               attr('langfuse.observation.output',p['state']),attr('langfuse.trace.metadata.execution',event['run'])]
        attrs += [attr('langfuse.observation.metadata.'+key,value) for key,value in md.items()]
        end=event['occurred']*1000000
        start=end-event.get('elapsedMs',0)*1000000
        span=dict(traceId=trace,spanId=k.replace('-','')[:16],name=name,kind=1,
                  startTimeUnixNano=str(start),endTimeUnixNano=str(end),attributes=attrs)
        scope=dict(scope=dict(name='buildflow'),spans=[span])
        resource=dict(attributes=[attr('service.name','buildflow')])
        result=self.call('otel/v1/traces',dict(resourceSpans=[dict(resource=resource,scopeSpans=[scope])]))
        if result.get('partialSuccess',{}).get('rejectedSpans'):raise RuntimeError('metrics unavailable')

if __name__=='__main__':
    Service(json.loads(input())).catalog()
