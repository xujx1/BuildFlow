"""Project-local stdio MCP. Only pre-approved, content-pinned artifacts may leave this machine."""
import re, fcntl, hashlib, json, os, subprocess, sys, tempfile
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / '.local'
REG = STATE / 'artifacts.json'

def load(path):
    return json.loads(path.read_text())

def save(path, data):
    with tempfile.NamedTemporaryFile(dir=STATE, mode='w', delete=False) as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)

def cli(*args):
    result = subprocess.run(['lark-cli', *args, '--as', 'user'], cwd=ROOT,
                            capture_output=True, timeout=100)
    if result.returncode:
        raise RuntimeError('Feishu request failed')
    row = json.loads(result.stdout)
    if row.get('ok') is not True or row.get('identity') != 'user':
        raise RuntimeError('Unexpected Feishu response')
    return row['data']

def publish(key):
    with (STATE/'sync.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        cfg = load(STATE/'approved.json')
        spec = cfg['items'][key]
        src = ROOT / 'docs' / spec['file']
        if src.resolve().parent != ROOT/'docs' or src.suffix != '.md':
            raise ValueError()
        content = src.read_bytes()
        if hashlib.sha256(content).hexdigest() != spec['sha256']:
            raise ValueError('New version must be approved')
        attachments={}
        for path,fp in spec.get('assets',{}).items():
            file=(ROOT/path).resolve()
            if not file.is_relative_to(ROOT) or file.suffix not in ['.html','.png']:
                raise ValueError('Outside approved project')
            data=file.read_bytes()
            if hashlib.sha256(data).hexdigest()!=fp:
                raise ValueError('Attachment content changed')
            attachments[file.suffix]=data
        if key.split('.')[2].lower()=='prd' and set(attachments)!={'.html','.png'}:
            raise ValueError('Missing prototype')
        reg = load(REG) if REG.exists() else {}
        if key not in reg:
            reg[key] = {**spec, 'status':'pending'}
            save(REG, reg)
            with tempfile.TemporaryDirectory(dir=STATE) as tmp:
                copy = Path(tmp) / 'document.md'
                copy.write_bytes(content)
                args = ['drive','+import','--type','docx','--folder-token',cfg['folder'],
                        '--file',str(copy.relative_to(ROOT)),'--name',spec['title']]
                data = cli(*args)
            reg[key]['url'] = data['url']
            save(REG, reg)
        doc = reg[key]
        url = urlsplit(doc['url'])
        if (url.scheme != 'https' or url.netloc != 'my.feishu.cn' or not url.path.startswith('/docx/')
                or any(doc.get(k)!=v for k,v in spec.items())):
            raise ValueError()
        response = cli('docs','+fetch','--doc',doc['url'])
        body = response['document']['content']
        if attachments:
            with tempfile.TemporaryDirectory(dir=STATE) as temp:
                directory=Path(temp)
                for ext,kind,tag in [('.png','image','img'),('.html','file','source')]:
                    name='BuildFlow.html' if ext=='.html' else 'overview.png'
                    if not re.search('<'+tag+r'[^>]*name="'+re.escape(name)+'"',body):
                        if doc.get('pending_media'):
                            raise ValueError('Verify previous media request first')
                        path=directory/name
                        path.write_bytes(attachments[ext])
                        doc['pending_media']=name
                        save(REG,reg)
                        cli('docs','+media-insert','--doc',doc['url'],'--type',kind,'--file',str(path.relative_to(ROOT)))
                        body=cli('docs','+fetch','--doc',doc['url'])['document']['content']
                    block=re.search('<'+tag+r'[^>]*name="'+re.escape(name)+'"[^>]*>',body)
                    if not block:raise ValueError('Media not linked')
                    if doc.get('pending_media')==name:
                        doc.pop('pending_media')
                        save(REG,reg)
                    if ext=='.html':
                        token=re.search(r'token="([A-Za-z0-9]+)"',block.group())[1]
                        dst=directory/'readback.html'
                        cli('docs','+media-download','--token',token,'--output',str(dst.relative_to(ROOT)))
                        if dst.read_bytes()!=attachments[ext]:raise ValueError('Prototype mismatch')
        if not all(marker in body for marker in [spec['title']]+spec['markers']):
            raise ValueError('Readback incomplete')
        doc['status'] = 'verified'
        save(REG, reg)
        return {k:doc[k] for k in ('title','url','status')}

def handle(req):
    method = req['method']
    if 'id' not in req:
        return
    answer = {'jsonrpc':'2.0','id':req['id']}
    if method == 'initialize':
        ver = req['params']['protocolVersion']
        result = {'protocolVersion':ver if ver in ['2024-11-05','2025-03-26','2025-06-18','2025-11-25'] else '2025-06-18',
                  'capabilities':{'tools':{}}, 'serverInfo':{'name':'buildflow-docs','version':'0.1.0'}}
    elif method == 'ping':
        result = {}
    elif method == 'tools/list':
        ids = list(load(STATE/'approved.json')['items']) if (STATE/'approved.json').exists() else []
        result = {'tools':[{'name':'archive_stage_document','description':'Upload a pre-approved BuildFlow document to the designated personal Feishu folder and verify it.',
                  'inputSchema':{'type':'object','properties':{'artifact':{'type':'string','enum':ids}},
                                 'required':['artifact'],'additionalProperties':False}}]}
    elif method == 'tools/call':
        try:
            params = req['params']
            if params['name'] != 'archive_stage_document' or set(params['arguments']) != {'artifact'}:
                raise ValueError()
            doc = publish(params['arguments']['artifact'])
            result = {'content':[{'type':'text','text':json.dumps(doc,ensure_ascii=False)}]}
        except Exception:
            result = {'isError':True,'content':[{'type':'text','text':'归档未核验。检查允许清单、飞书授权与待核记录。'}]}
    else:
        return {**answer,'error':{'code':-32601,'message':'Unknown method'}}
    return {**answer,'result':result}

if __name__ == '__main__':
    for line in sys.stdin:
        try:
            response = handle(json.loads(line))
        except Exception:
            response = {'jsonrpc':'2.0','id':None,'error':{'code':-32600,'message':'Invalid request'}}
        if response:
            print(json.dumps(response, ensure_ascii=False),flush=True)
