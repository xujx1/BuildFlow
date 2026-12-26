"""Explicit project-level authorization, manual version pinning and receipt recovery."""
import argparse
import re
import sys
from pathlib import Path

from feishu_mcp import ID, PRIVATE, ROOT, blob, checked, load, locked, paths, pin, publish, read, save, versions


def configure(root, config, args):
    if args.action == 'disable':
        config.pop('automatic', None)
        return 'disabled'
    if not config.get('folder') and args.folder:
        config['folder'] = args.folder
    if args.folder and args.folder != config.get('folder') or not config.get('folder'):
        raise ValueError('Folder missing or mismatch')
    if not re.fullmatch(ID, args.project) or args.run and not re.fullmatch(ID, args.run):
        raise ValueError('Invalid project or run')
    if args.action == 'enable':
        config['automatic'] = dict(root=str(root), project=args.project, run=args.run or '*', folder=config['folder'])
        return 'enabled'
    if not args.run or min(args.version, args.attempt) < 1:
        raise ValueError('Invalid run or version')
    if args.file.parent != Path('docs') or args.file.suffix != '.md':
        raise ValueError('Expected docs/*.md')
    if not args.title.strip() or PRIVATE.search(args.title.encode()) or any(not m.strip() for m in args.marker):
        raise ValueError('Invalid title or markers')
    spec = dict(file=args.file.name, sha256=pin(root,args.file), title=args.title,
                markers=args.marker, stage=args.stage, snapshot=True)
    if args.doc == 'prd':
        spec['assets'] = assets(root, args)
    key = f'{args.project}.{args.run}.{args.doc}.{args.attempt}.v{args.version}'
    existing = versions(config['items'], key).get(args.version)
    if existing and config['items'][existing] != spec:
        raise ValueError('Choose a new version')
    config['items'][key] = spec
    return key


def assets(root, args):
    if not args.html or not args.preview or args.html.suffix != '.html' or args.preview.suffix != '.png':
        raise ValueError('PRD needs --html and --preview')
    return {str(checked(root, f).relative_to(root)):pin(root, f) for f in (args.preview, args.html)}


def reconcile(root, cfg, registry, args):
    """Read back a previously updated legacy PRD. Do not write to the remote document."""
    current = cfg['items'][args.key]
    if args.key.split('.')[2].lower() != 'prd' or current.get('automatic'):
        raise ValueError('Expected a manual PRD key')
    reg = load(registry)
    url = reg[args.key]['url']
    if any(not m.strip() for m in args.marker):
        raise ValueError('Missing revision marker')
    fingerprint = pin(root, Path('docs')/current['file'])
    source = read(root, blob(root, fingerprint, '.md')).decode('utf-8')
    requirements = re.findall(r'BF[0-9]{2,}', source)
    spec = dict(current, snapshot=True, read_only=True, assets=assets(root, args),
                names={'.html':args.html.name, '.png':args.preview.name}, sha256=fingerprint,
                markers=list(dict.fromkeys(current['markers']+args.marker+requirements)))
    prefix = args.key.rsplit('.v',1)[0]+'.v'
    known = versions(cfg['items'], prefix)
    version = max(known)
    key = known[version]
    if cfg['items'][key] != spec:
        key = prefix+str(version+1)
    cfg['items'][key] = spec
    reg.setdefault(key, dict(spec, status='pending', url=url))
    save(registry, reg)
    return key


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    actions = ('enable', 'disable', 'recover', 'reconcile', 'pin')
    if argv[:1] == ['--root'] and len(argv) >= 3:
        argv = argv[2:]+argv[:2]
    # Preserve the original positional RUN STAGE DOC FILE command.
    if argv and argv[0] not in (*actions, '-h', '--help'):
        argv.insert(0, 'pin')
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='action',required=True)
    for name in actions:
        cmd = commands.add_parser(name)
        cmd.add_argument('--root', type=Path, default=ROOT)
        if name in ('pin', 'enable'):
            cmd.add_argument('--folder')
            cmd.add_argument('--project', default='BuildFlow', required=name == 'enable')
        if name == 'enable':
            cmd.add_argument('--run')
        if name in ('recover', 'reconcile'):
            cmd.add_argument('key')
        if name == 'recover':
            cmd.add_argument('--url', help='Bind an existing document after an interrupted import')
            cmd.add_argument('--retry-import', action='store_true', help='Only after checking no document exists')
            cmd.add_argument('--retry-media', action='store_true', help='Only after checking the attachment is absent')
        if name in ('pin', 'reconcile'):
            cmd.add_argument('--marker', action='append', required=True)
            cmd.add_argument('--html', type=Path)
            cmd.add_argument('--preview', type=Path)
        if name == 'pin':
            cmd.add_argument('run')
            cmd.add_argument('stage',type=int,choices=range(9))
            cmd.add_argument('doc',choices='prd prototype design report test release review spec code notes'.split())
            cmd.add_argument('file',type=Path)
            cmd.add_argument('--version',type=int,required=True)
            cmd.add_argument('--attempt',type=int,default=1)
            cmd.add_argument('--title',required=True)
    args = parser.parse_args(argv)
    root, state, registry = paths(args.root)
    if args.action == 'recover':
        if bool(args.url) + args.retry_media + args.retry_import > 1:
            parser.error('Run each recovery operation separately')
        print(publish(args.key, root, recover_url=args.url, retry_media=args.retry_media,
                      retry_import=args.retry_import, recover=True)['status'])
        return
    with locked(state):
        dest = state/'approved.json'
        cfg = load(dest) if dest.exists() else dict(folder=getattr(args,'folder',None),items={})
        if args.action == 'reconcile':
            result = reconcile(root, cfg, registry, args)
        else:
            result = configure(root, cfg, args)
        save(dest, cfg)
    print(result,flush=True)
    if args.action == 'reconcile':
        print(publish(result, root, check_only=True)['status'])


if __name__ == '__main__':
    try:
        main()
    except (KeyError, ValueError, OSError, RuntimeError, IndexError) as exc:
        sys.exit('Approval or verification failed. Check local scope, versions and pending receipts ('+type(exc).__name__+').')
