"""Register exact personal files for a specific stage. No network activity."""
import argparse,hashlib,json,re
from pathlib import Path
from feishu_mcp import ROOT, STATE, load, save

def pin(path):
    src=(ROOT/path).resolve()
    if not src.is_relative_to(ROOT) or src.is_symlink(): raise ValueError('Outside BuildFlow')
    data=src.read_bytes()
    if src.suffix in ('.html','.md') and re.search(rb'(?i)(sk-lf-|pk-lf-|github_pat_|ghp_|-----BEGIN [A-Z ]*PRIVATE KEY|/Users/|file://)',data):
        raise ValueError('Private content')
    return hashlib.sha256(data).hexdigest()

def main():
    p=argparse.ArgumentParser()
    p.add_argument('run')
    p.add_argument('stage',type=int,choices=range(9))
    p.add_argument('doc',choices='prd prototype design report test release review spec code notes'.split())
    p.add_argument('file',type=Path)
    p.add_argument('--version',type=int,required=True)
    p.add_argument('--attempt',type=int,default=1)
    p.add_argument('--title',required=True)
    p.add_argument('--marker',action='append',required=True)
    p.add_argument('--folder')
    p.add_argument('--html',type=Path)
    p.add_argument('--preview',type=Path)
    args=p.parse_args()
    if not re.fullmatch('[A-Za-z0-9_-]{1,56}',args.run) or min(args.version,args.attempt)<1:p.error('Invalid run or version')
    if args.file.parent!=Path('docs') or args.file.suffix!='.md':p.error('Expected docs/*.md')
    STATE.mkdir(exist_ok=True,mode=0o700)
    dest=STATE/'approved.json'
    cfg=load(dest) if dest.exists() else dict(folder=args.folder,items={})
    if not cfg['folder'] or args.folder and args.folder!=cfg['folder']:p.error('Folder required or mismatch')
    spec=dict(file=args.file.name,sha256=pin(args.file),title=args.title,markers=args.marker,stage=args.stage)
    if args.doc=='prd':
        if not args.html or not args.preview or args.html.suffix!='.html' or args.preview.suffix!='.png':
            p.error('PRD needs --html and --preview')
        spec['assets']={str(f):pin(f) for f in (args.preview,args.html)}
    key=f'BuildFlow.{args.run}.{args.doc}.{args.attempt}.v{args.version}'
    if key in cfg['items'] and cfg['items'][key]!=spec:p.error('Choose a new version')
    cfg['items'][key]=spec
    save(dest,cfg)
    print(key)
if __name__=='__main__':main()
