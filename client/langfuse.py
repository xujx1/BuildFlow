"""Opt-in BuildFlow catalog management and redacted OTLP telemetry."""
import base64
import hashlib
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

from resources import (ROOT, STAGES, matches_prompt, matches_skill, reviewed_stage,
                       skill_files, stage_name)

HOST = 'https://jp.cloud.langfuse.com'
OUTCOME = 'buildflow.stage.result'
QUALITY = 'buildflow.artifact.quality'


def quality_name(product,stage):
    if product not in ('b','c'):raise ValueError('Product required')
    return 'buildflow.'+product+'.'+STAGES[stage]+'.quality'

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Service:
    def __init__(self, pair):
        self.namespace = hashlib.sha256((HOST+'\n'+pair[0]).encode()).hexdigest()
        self.auth = base64.b64encode(':'.join(pair).encode()).decode()

    def call(self, path, obj=None, method=None):
        req = urllib.request.Request(
            HOST + '/api/public/' + path,
            headers={'Authorization': 'Basic ' + self.auth, 'Content-Type': 'application/json',
                     'x-langfuse-ingestion-version': '4'},
            data=None if obj is None else json.dumps(obj).encode(), method=method)
        for attempt in range(6):
            try:
                return self._request(req,path,obj,method)
            except urllib.error.HTTPError as e:
                if e.code!=429 or attempt==5 or not getattr(self,'publishing',False):raise RuntimeError((path.split('?')[0],e.code)) from None
                time.sleep(min(60,max(2**(attempt+1),int(e.headers.get('retry-after','0')) if e.headers.get('retry-after','').isdigit() else 0)))

    def _request(self,req,path,obj,method):
        try:
            with urllib.request.build_opener(NoRedirect()).open(req, timeout=12) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code == 429:raise
            if e.code == 404 and obj is None and method in (None, 'GET'):
                return None
            # Do not reflect request bodies, response text or credentials into logs.
            raise RuntimeError((path.split('?')[0], e.code)) from None

    def stage_resources(self, stage, product='c'):
        from rubrics import rubric_name
        name = stage_name(stage,product)
        def skill(key):
            return self.call('skills/'+key+'?label=latest&includeContent=true')
        def prompt(key):
            return self.call('v2/prompts/'+key+'?label=production')
        return (skill('buildflow-'+product),skill(name),prompt(name),prompt(rubric_name(stage,product)))

    def _skill(self, name, files):
        path = 'skills/' + name
        current = self.call(path + '?label=latest&includeContent=true')
        if current:
            # Cloud is authoritative. Provisioning never publishes over an edited version.
            return current['version']
        payload = [dict(path=p, content=body) for p, body in files.items()]
        current = self.call('skills', dict(files=payload, commitMessage='BuildFlow initial product instructions'))
        version = current['version']
        saved = self.call(path + '?version=' + str(version) + '&includeContent=true')
        if not matches_skill(saved, name, files) or saved['version'] != version:
            raise RuntimeError('Skill readback failed: ' + name)
        return version

    def _prompt(self, name, template):
        path = 'v2/prompts/' + name
        current = self.call(path + '?label=latest')
        if current:return current['version']
        current = self.call('v2/prompts', dict(name=name, type='text', prompt=template,
                    labels=['production'], tags=['buildflow','buildflow-'+name.split('-')[1]]))
        version = current['version']
        saved = self.call(path + '?label=production')
        if not matches_prompt(saved, name, template) or saved['version'] != version:
            raise RuntimeError('Prompt readback failed: ' + name)
        return version

    def catalog(self, products=('c','b')):
        from resources import root_files
        from rubrics import backup,rubric_name,evaluator
        self.publishing=True
        try:
            self._rule('BuildFlow stage outcome', 'evaluator.ts', OUTCOME)
            for product in products:
                root = 'buildflow-'+product
                print(root,self._skill(root,root_files(product)),flush=True)
                for i, key in enumerate(STAGES):
                    name, skill, prompt = reviewed_stage(i,product)
                    sv = self._skill(name, {'SKILL.md':skill})
                    pv = self._prompt(name,prompt)
                    rv = self._prompt(rubric_name(i,product),json.dumps(backup(i,product),ensure_ascii=False,indent=2))
                    print(name,'skill',sv,'prompt',pv,'rubric',rv,flush=True)
                    self._rule('BuildFlow '+product.upper()+' '+key+' quality',None,
                               quality_name(product,i),evaluator(i,product))
        finally:
            self.publishing=False

    def find(self, endpoint, name):
        cursor = ''
        while True:
            page = self.call('v2/' + endpoint + '?limit=50' + cursor)
            for item in page['data']:
                if item['name'] == name:
                    return item
            nxt = page.get('meta', {}).get('nextCursor')
            if not nxt:
                return None
            cursor = '&cursor=' + urllib.parse.quote(nxt, safe='')

    def _rule(self, name, filename, observation, code=None):
        if code is None:code = (ROOT / 'client' / filename).read_text(encoding='utf-8')
        ev = self.find('evaluators', name)
        if not ev:
            ev = self.call('v2/evaluators', dict(type='code', name=name,
                                                sourceCodeLanguage='TYPESCRIPT', sourceCode=code))
        check = self.call('v2/evaluators/' + ev['id'])
        if not check or check['name'] != name or check['sourceCode'] != code:
            raise RuntimeError('Review existing evaluator before publishing: ' + name)
        filters = [dict(type='stringOptions', column='name', operator='any of', value=[observation])]
        rule = self.find('evaluation-rules', name)
        if not rule:
            rule = self.call('v2/evaluation-rules', dict(name=name, enabled=True, target='observation',
                             sampling=1, filter=filters, evaluatorAssignments=[{'evaluatorId': ev['id']}]))
        read = self.call('v2/evaluation-rules/' + rule['id'])
        if (not read or read['name'] != name or not read['enabled'] or read['target'] != 'observation'
                or read['sampling'] != 1 or read['filter'] != filters
                or [a['evaluatorId'] for a in read['evaluatorAssignments']] != [ev['id']]):
            raise RuntimeError('Review existing evaluation rule before publishing: ' + name)
        print('verified', name, flush=True)

    @staticmethod
    def trace_id(session,project,run):
        return hashlib.sha256((session + ':' + project + ':' + run).encode()).hexdigest()[:32]

    @staticmethod
    def span_id(key):
        return uuid.uuid5(uuid.NAMESPACE_URL,key).hex[:16]

    def observe(self, event):
        p = event['payload']
        if event.get('skill') != 'buildflow' or p['kind'] not in ('stage', 'usage', 'artifact', 'assessment'):
            return
        stage_name(p['stage'])
        usage = p['kind'] == 'usage'
        artifact = p['kind']=='artifact'
        assessment = p['kind']=='assessment'
        state = 'assessment' if assessment else 'artifact' if artifact else 'usage' if usage else p['state']
        terminal = state in ('failed', 'done', 'completed')
        if not usage and not artifact and not assessment and not terminal and state not in ('running', 'waiting', 'skipped', 'superseded'):
            raise ValueError('Invalid state')
        run = event['run']
        if not re.fullmatch('[0-9a-f]{32}', run):
            raise ValueError('Invalid execution id')
        session = p.get('sessionId')
        if not isinstance(session,str) or not re.fullmatch('bf-[a-f0-9]{32}',session):
            raise ValueError('Missing scoped Codex session')
        trace = self.trace_id(session,p['project'],run)
        root_id = self.span_id(trace + ':execution')
        attempt_id = self.span_id(f"{trace}:stage:{p['stage']}:{p['attempt']}")
        span_key = trace + ':' + str(event['seq'])
        md = {field: p[field] for field in ('stage', 'attempt', 'tokens', 'elapsedMs', 'quality', 'checks',
                                            'skillVersion', 'promptVersion', 'rubricVersion', 'rootVersion','reviewerScore','reviewerChecks','fromStage','fromAttempt','requirementVersion','releaseVersion')
              if type(p.get(field)) is int and p[field] >= 0}
        if p.get('resourceSource') in ('local','langfuse','cache'):md['resourceSource']=p['resourceSource']
        if p.get('skipReason') in ('local','deferred','declined'):md['skipReason']=p['skipReason']
        if p.get('decision') in ('accepted','rejected','authorized'):md['decision']=p['decision']
        if p.get('changeCode') in ('return','revision','retry','repeat','addition'):
            md['changeCode']=p['changeCode']
        if type(p.get('reviewerPassed')) is bool:md['reviewerPassed']=str(p['reviewerPassed']).lower()
        if p.get('product') in ('b','c'):
            md['product']=p['product']
        if p.get('mode') in ('quick', 'standard', 'professional'):
            md['mode'] = p['mode']
        if p.get('reasonCode') in ('approval', 'requirements', 'prototype', 'test', 'build', 'timeout',
                                   'deployment', 'interrupted', 'review', 'dependency', 'rejected', 'revision'):
            md['reasonCode'] = p['reasonCode']
        end = event['occurred'] * 1000000
        start = end - md.get('elapsedMs', 0) * 1000000

        def attr(key, value):
            return dict(key=key, value=dict(stringValue=str(value)))

        def span(name, output, suffix='', *, parent=attempt_id, identifier=None, begin=None, fields=None):
            attrs = [attr('langfuse.session.id', session), attr('langfuse.trace.name', 'BuildFlow · '+run[:8]), attr('langfuse.observation.type', 'span'),
                     attr('langfuse.observation.output', output), attr('langfuse.trace.metadata.execution', run)]
            attrs.extend(attr('langfuse.observation.metadata.' + key, value) for key, value in (fields if fields is not None else md).items())
            result=dict(traceId=trace,spanId=identifier or self.span_id(span_key+suffix),name=name,kind=1,
                        startTimeUnixNano=str(start if begin is None else begin),endTimeUnixNano=str(end),attributes=attrs)
            if parent:result['parentSpanId']=parent
            if state=='failed' and name==OUTCOME:result['status']={'code':2,'message':md.get('reasonCode','failed')}
            return result

        if assessment:
            if p.get('metric') not in ('case','defect','resolved','rescore','signoff'):
                raise ValueError('Invalid assessment')
            fields={k:p[k] for k in ('stage','attempt','sourceStage','sourceAttempt','points','score','accepted')
                    if type(p.get(k)) in (int,bool)}
            if p.get('reason') in ('scope','design','implementation','coverage','release','evidence','correction','regression','clarification'):
                fields['reason']=p['reason']
            for k in ('ref','requirement'):
                if isinstance(p.get(k),str) and re.fullmatch('[a-f0-9]{32}',p[k]):fields[k]=p[k]
            if p.get('result') in ('planned','passed','failed','skipped'):fields['result']=p['result']
            spans=[span('buildflow.assessment.'+p['metric'],str(fields.get('score',fields.get('result',p['metric']))),fields=fields)]
        elif artifact:
            if (p.get('doc') not in ('prd','prototype','design','report','test','release','review','spec','code','notes')
                    or p.get('sync') not in ('pending','failed','verified') or type(p.get('version'))!=int or p['version']<1):
                raise ValueError('Invalid artifact reference')
            fields={k:p[k] for k in ('stage','attempt','doc','version','sync')}
            spans=[span('buildflow.artifact.version',p['sync'],begin=end,fields=fields)]
        elif usage:
            if 'tokens' not in md:
                raise ValueError('Invalid usage evidence')
            md = {k: md[k] for k in ('stage', 'attempt', 'tokens')}
            start = end
            if p.get('usageSource') in ('host','turn'):md['usageSource']=p['usageSource']
            spans = [span('buildflow.stage.usage', state)]
            if all(type(p.get(k)) is int and p[k]>=0 for k in ('inputTokens','outputTokens')):
                attrs=spans[0]['attributes']
                attrs[2]=attr('langfuse.observation.type','generation')
                attrs.append(attr('langfuse.observation.usage_details',json.dumps(
                    {'input':p['inputTokens'],'output':p['outputTokens'],'total':p['inputTokens']+p['outputTokens']})))
                if type(p.get('costMicros')) is int:
                    attrs.append(attr('langfuse.observation.cost_details',json.dumps({'total':p['costMicros']/1000000})))
        else:
            spans = [span(OUTCOME if terminal else 'buildflow.stage.transition', state,begin=start if terminal else end)]
        if terminal and 'quality' in md:
            if md['quality'] > 100 or md.get('checks', 0) > 15:
                raise ValueError('Invalid quality evidence')
            output = 'bfq:{}:{}:{}'.format(md['stage'], md['quality'], md.get('checks', '-'))
            observation = QUALITY
            if 'product' in md and 'weights' in p:
                observation=quality_name(md['product'],md['stage'])
                weights=p['weights']
                if (len(weights)!=4 or not all(type(x) is int and 1<=x<=97 for x in weights)
                    or sum(weights)!=100 or type(p['threshold'])!=int or not 1<=p['threshold']<=100):
                    raise ValueError('Invalid evaluation settings')
                output = 'bfq:{}:{}:{}:{}:{}:{}:{}'.format(md['product'],md['stage'],md['quality'],md['checks'],
                                ','.join(map(str,weights)),p['threshold'],md['rubricVersion'])
            spans.append(span(observation, output, ':quality',parent=spans[0]['spanId'],begin=end))
        # Live spans are immutable. End-to-end timing belongs to a separate closing span.
        if event.get('anchor'):
            title=f"{p['stage']+1:02d} {STAGES[p['stage']]} · {p['attempt']}"
            spans.insert(0,span(title,'attempt',parent=root_id,identifier=attempt_id,begin=end))
            if 'changeCode' in md:
                spans.append(span('buildflow.stage.'+md['changeCode'],md['changeCode'],':change',begin=end))
        if event.get('root'):
            root=span('BuildFlow · '+run[:8],'execution',parent=None,identifier=root_id,begin=end,fields={})
            if event.get('batchEnd'):root['endTimeUnixNano']=str(event['batchEnd']*1000000)
            spans.insert(0,root)
        if state in ('completed','failed') and 'runStarted' in event:
            origin=event['runStarted']
            if type(origin)!=int or not 0<origin<=event['occurred']:raise ValueError('Invalid execution time')
            fields={'elapsedMs':event['occurred']-origin}
            if 'tokens' in md:fields['tokens']=md['tokens']
            spans.append(span('buildflow.execution.duration',state,':duration',parent=root_id,
                              begin=origin*1000000,fields=fields))
        self.send_spans(spans)
        return trace

    def send_spans(self,spans):
        scope = dict(scope=dict(name='buildflow'), spans=spans)
        resource = dict(attributes=[dict(key='service.name',value=dict(stringValue='buildflow'))])
        result = self.call('otel/v1/traces', dict(resourceSpans=[dict(resource=resource, scopeSpans=[scope])]))
        if int(result.get('partialSuccess', {}).get('rejectedSpans', 0)):
            raise RuntimeError('Metrics unavailable')


if __name__ == '__main__':
    Service(json.loads(input())).catalog()
