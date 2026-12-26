"""Loopback only. Read verified links at request time. Never ship local registry with static assets."""
import json, re
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT=Path(__file__).resolve().parents[1]
def page():
    source=(ROOT/'server/public/index.html').read_text()
    registry=ROOT/'.local/artifacts.json'
    if not registry.exists():
        return source.encode()
    docs=[]
    for key,row in json.loads(registry.read_text()).items():
        if (not key.startswith('BuildFlow.initial.') or row.get('status')!='verified'
            or not re.fullmatch(r'https://my\.feishu\.cn/docx/[A-Za-z0-9]+', row.get('url',''))
            or not re.fullmatch(r'[\w ·.]+',row['title']) or row['stage'] not in range(9)):
            continue
        docs.append({k:row[k] for k in ('stage','title','url')})
    return source.replace('/*LOCAL_DOCS*/null',json.dumps(docs)).encode()

class Preview(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get('Host') != '127.0.0.1:48762' or self.path!='/' or self.headers.get('Sec-Fetch-Site')=='cross-site':
            self.send_error(404)
            return
        page_bytes=page()
        self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(page_bytes)
if __name__=='__main__':
    ThreadingHTTPServer(('127.0.0.1',48762),Preview).serve_forever()
