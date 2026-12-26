"""Run only against an ephemeral SQLite database."""
import pathlib
import sqlite3

root = pathlib.Path(__file__).parent
def sql(name):
    return (root / (name + '.sql')).read_text()

db = sqlite3.connect(':memory:')
db.executescript(sql('001'))
db.executescript(sql('rollback'))
db.executescript(sql('001'))
args = dict(owner='alice', device='dev1', run='run1', seq=2,
            occurred=21, received=22, payload='{"tokens":25}')
def put(**updates):
    return db.execute(sql('write'), {**args, **updates}).rowcount
def read(name):
    return db.execute(sql(name), args).fetchall()

assert put() == 1 and put() == 0
assert put(payload='{"tokens":999}') == 0 and read('read')[0][-1] == args['payload']
assert read('latest')[0][-1] == 1
assert put(seq=1, received=25, occurred=18) == 1
assert put(owner='other', seq=3) == 1
assert put(run='@heartbeat', seq=1) == 1
assert read('heartbeat') == [('dev1', 22)]
assert len(read('latest')) == 1 and read('latest')[0][2] == 2 and read('latest')[0][-1] == 0
assert [r[2] for r in read('read')] == [1, 2]
assert put(device='dev2') == 1 and len(read('latest')) == 2
try:
    db.executescript(sql('rollback'))
except sqlite3.IntegrityError:
    assert len(read('read')) == 2
else:
    raise AssertionError('rollback must fail on populated tables')
print('PASS: schema, empty rollback, replay, conflict preservation, gap repair, tenant/device isolation, heartbeat, nonempty rollback guard')
