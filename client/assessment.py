"""Bounded feedback for a single active skill. Only opaque references leave the device."""
import hashlib
import json


def validate(c, run, data):
    if not isinstance(data, dict):
        raise ValueError('Expected an assessment object')
    last = c.latest(run)
    if not last:
        raise ValueError('Missing stage')
    stage = data.get('stage', last['payload']['stage'])
    attempt = data.get('attempt', last['payload']['attempt'])

    def check(ok):
        if not ok:
            raise ValueError('Invalid assessment or target')

    def target(i, n):
        check(type(i) is int and type(n) is int and 0 <= i < 9 and n > 0)
        step = c.latest(run, i, n)
        check(step)
        return step['payload']

    def opaque(value):
        check(isinstance(value, str) and 0 < len(value.strip()) <= 128)
        return hashlib.sha256((run+'\0'+value).encode()).hexdigest()[:32]

    current = target(stage, attempt)
    metric = data.get('metric')
    fields = {'signoff': {'score','accepted'}, 'rescore': {'score','reason'},
              'defect': {'sourceStage','sourceAttempt','points','reason'}, 'resolved': set(),
              'case': {'requirement','result'}}
    check(isinstance(metric,str) and metric in fields)
    check(set(data) - {'stage','attempt'} == fields[metric] | {'metric','ref'})
    p = dict(data, kind='assessment', stage=stage, attempt=attempt, ref=opaque(data['ref']))
    if 'score' in p:
        check(type(p['score']) is int and 0 <= p['score'] <= 100)
    if metric == 'case':
        p['requirement'] = opaque(p['requirement'])
        check(p['result'] in ('planned','passed','failed','skipped'))
    elif metric == 'signoff':
        check(type(p['accepted']) is bool)
    elif metric == 'rescore':
        check('reviewerScore' in current and p['reason'] in ('evidence','correction','regression','clarification'))
    elif metric == 'defect':
        target(p['sourceStage'], p['sourceAttempt'])
        check(type(p['points']) is int and 1 <= p['points'] <= 100)
        check(p['reason'] in ('scope','design','implementation','coverage','release'))
    return p


def is_new(db, run, p):
    row = db.execute("""SELECT event FROM queue WHERE run=? AND
        json_extract(event,'$.payload.kind')='assessment' AND json_extract(event,'$.payload.ref')=?
        ORDER BY seq DESC LIMIT 1""", (run, p['ref'])).fetchone()
    prior = json.loads(row[0])['payload'] if row else {}
    if prior == p:
        return False
    if p['metric']=='signoff' and p['accepted']:
        rejection = db.execute("""SELECT max(seq) FROM queue WHERE run=?
            AND json_extract(event,'$.payload.metric')='signoff'
            AND json_extract(event,'$.payload.accepted')=0""",(run,)).fetchone()[0]
        if rejection:
            repaired = verified = False
            for body, in db.execute('SELECT event FROM queue WHERE run=? AND seq>? ORDER BY seq',(run,rejection)):
                step=json.loads(body)['payload']
                if step['kind']!='stage':continue
                if step['stage']<=5:
                    repaired=step['stage']==5 and step['state']=='done'
                    verified=False
                if step['stage']==6:
                    verified=repaired and step['state']=='done'
            if not verified:raise ValueError('Repair and verify before accepting a rejected delivery')
    if p['metric'] == 'resolved':
        if prior.get('metric') != 'defect':
            raise ValueError('No open defect')
    elif prior and not (p['metric'] == prior['metric'] == 'case' and p['requirement'] == prior['requirement']):
        raise ValueError('Assessment reference already used')
    return True
