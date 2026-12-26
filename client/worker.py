"""One bounded worker per explicit run. Closing or pausing stops heartbeats."""
import fcntl, sys, time
from flow import runtime, now

def watch(client, run, sleep=time.sleep, budget=3600):
    client.session(run,flush=True)
    with (client.folder/(run+'.worker.lock')).open('a') as lock:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:return
        stop=time.monotonic()+budget
        heartbeat=0
        pause=1
        while time.monotonic()<stop:
            pending=client.flush(run)
            last=client.latest(run)
            active=last and last['payload']['state']=='running' and now()-last['occurred']<3600000
            try:client.session(run)
            except ValueError:active=False
            if active and client.sender and client.permitted(run,0) and time.monotonic()>=heartbeat:
                try:client.heartbeat(run)
                except Exception:pass
                heartbeat=time.monotonic()+35
            if not active and not pending:
                # Release the lease before checking the queue to cover a concurrent transition.
                fcntl.flock(lock,fcntl.LOCK_UN)
                if last!=client.latest(run) or client.flush(run):client.kick(run)
                return
            sleep(pause if pending else 2)
            pause=min(30,pause*2) if pending else 1

if __name__=='__main__':
    root,project,run=sys.argv[1:]
    watch(runtime(root,project=project),run)
