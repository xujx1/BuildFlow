"""Per-project, memory-only remote credentials. Never monitor Codex sessions."""
import json, os, socket, socketserver, sqlite3, sys, time
from pathlib import Path
from langfuse import Service
from flow import ROOT, sender

PATH=ROOT/'.local'/'skill.sock'

def request(channel,run,seq):
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
        s.settimeout(16)
        s.connect(str(PATH))
        s.sendall(json.dumps([channel,run,seq]).encode()+b'\n')
        if s.recv(4)!=b'ok':raise OSError('Skill relay unavailable')

def deliver(channel):
    def send(event):
        request(channel,event.get('scopeRun',event['run']),event['seq'])
    return send

def serve(config):
    post=sender(config)
    lf=Service(config['lf']) if config.get('lf') else None
    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            self.connection.settimeout(4)
            try:
                channel,run,seq=json.loads(self.rfile.readline(512))
                with sqlite3.connect(PATH.parent/'queue.sqlite') as db:
                    session=db.execute('SELECT expires,closed FROM sessions WHERE run=?',(run,)).fetchone()
                    if not session:raise ValueError()
                    if channel=='heartbeat':
                        if session[0]<time.time()*1000 or session[1]:raise ValueError()
                        post(dict(skill='buildflow',run='@heartbeat',seq=time.time_ns()//1000,
                                  occurred=int(time.time()*1000),payload=dict(project='BuildFlow',kind='heartbeat')))
                    else:
                        row=db.execute('SELECT event,delivered,observed FROM queue WHERE run=? AND seq=?',(run,seq)).fetchone()
                        event=json.loads(row[0])
                        if event['skill']!='buildflow' or event['payload']['project']!='BuildFlow':raise ValueError()
                        if channel=='site' and not row[1]:post(event)
                        elif channel=='metrics' and not row[2]:
                            if not lf:raise ValueError()
                            lf.observe(event)
                        elif channel not in ['site','metrics']:raise ValueError()
                self.wfile.write(b'ok')
            except Exception:self.wfile.write(b'no')
    os.umask(0o077)
    PATH.parent.mkdir(mode=0o700,exist_ok=True)
    if PATH.is_socket():
        try:
            with socket.socket(socket.AF_UNIX) as conn:conn.connect(str(PATH))
        except ConnectionRefusedError:PATH.unlink()
        else:raise RuntimeError('Relay already active')
    class Relay(socketserver.ThreadingUnixStreamServer):
        daemon_threads=True
        def handle_error(self,*args):pass
    with Relay(str(PATH),Handler) as relay:
        print('BuildFlow skill relay ready',flush=True)
        try:relay.serve_forever()
        finally:PATH.unlink(missing_ok=True)

if __name__=='__main__':serve(json.loads(input()))
