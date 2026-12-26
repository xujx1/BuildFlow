"""An explicit, per-workspace opt-in to macOS Keychain. No secret in argv or state files."""
import argparse, ctypes as c, hashlib, json, os, pathlib, re, sys

def account(root,project):
    if not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,55}', project): raise ValueError('Invalid project')
    return hashlib.sha256((str(pathlib.Path(root).resolve())+'\n'+project).encode()).hexdigest()

def keychain(key, value=None, delete=False):
    if sys.platform!='darwin':raise OSError('Keychain requires macOS')
    sec=c.CDLL('/System/Library/Frameworks/Security.framework/Security')
    cf=c.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
    name=b'BuildFlow.skill'
    key=key.encode()
    item=c.c_void_p()
    length=c.c_uint32()
    data=c.c_void_p()
    args=(None,len(name),name,len(key),key)
    try:
        status=sec.SecKeychainFindGenericPassword(*args,c.byref(length),c.byref(data),c.byref(item))
        if status==-25300:
            if value is None:return None
            status=sec.SecKeychainAddGenericPassword(*args,len(value),value,None)
        elif not status:
            if delete:status=sec.SecKeychainItemDelete(item)
            elif value is None:return c.string_at(data,length.value)
            else:status=sec.SecKeychainItemModifyAttributesAndData(item,None,len(value),value)
        if status:raise OSError('Keychain error '+str(status))
    finally:
        if data:sec.SecKeychainItemFreeContent(None,data)
        if item:cf.CFRelease(item)

def workspace_account(feed):
    return hashlib.sha256(('site-workspace:'+str(pathlib.Path(feed).resolve(strict=True))).encode()).hexdigest()

def save_workspace(feed,url,access):
    if not re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site',url) or not access:
        raise ValueError('Expected a private Sites endpoint')
    entry=workspace_account(feed)
    raw=json.dumps(dict(url=url,access=access)).encode()
    keychain(entry,raw)
    if keychain(entry)!=raw:raise OSError('Workspace keychain readback failed')

def workspace(root):
    feed=pathlib.Path(root)/'.buildflow'/'feed.json'
    if sys.platform!='darwin' or not feed.is_file() or feed.is_symlink():return None
    source=pathlib.Path(json.loads(feed.read_text()))
    if not source.is_absolute() or not source.is_dir():return None
    raw=keychain(workspace_account(source))
    if not raw:return None
    cfg=json.loads(raw)
    if set(cfg)!={'url','access'} or not cfg['access']:raise ValueError('Invalid workspace site')
    return cfg

def config(root,project):
    key=account(root,project)
    marker=pathlib.Path(root)/'.local'/('keychain-'+key)
    if not marker.is_file():return None
    raw=keychain(key)
    if not raw:raise OSError('BuildFlow Keychain entry missing')
    return json.loads(raw)

def store(root,project,cfg):
    key=account(root,project)
    folder=pathlib.Path(root)/'.local'
    if folder.is_symlink():raise ValueError('Unsafe state directory')
    marker=folder/('keychain-'+key)
    if cfg is None:
        marker.unlink(missing_ok=True)
        keychain(key,delete=True)
        return
    if not isinstance(cfg,dict) or set(cfg)-{'url','access','device_key','lf'}:raise ValueError('Unexpected settings')
    if not re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site',cfg['url']):raise ValueError('Expected private site')
    if not 32<=len(cfg['device_key'])<=150:raise ValueError('Invalid device key')
    if 'lf' in cfg and (not isinstance(cfg['lf'],list) or len(cfg['lf'])!=2 or not all(isinstance(v,str) and v for v in cfg['lf'])):raise ValueError('Invalid integration')
    folder.mkdir(exist_ok=True,mode=0o700)
    keychain(key,json.dumps(cfg).encode())
    marker.touch(mode=0o600,exist_ok=True)
    if config(root,project)!=cfg:raise OSError('Readback failed')

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('command',choices=['save','status','remove','workspace'])
    p.add_argument('--root',type=pathlib.Path,default=pathlib.Path.cwd())
    p.add_argument('--project',default='BuildFlow')
    a=p.parse_args()
    if a.command=='workspace':
        data=json.load(sys.stdin)
        save_workspace(a.root,data['url'],data['access'])
        print('Workspace configured')
        sys.exit(0)
    if a.command=='save':store(a.root,a.project,json.loads(input()))
    elif a.command=='remove':store(a.root,a.project,None)
    cfg=config(a.root,a.project)
    print(json.dumps({'configured':bool(cfg),'metrics':bool(cfg and cfg.get('lf'))}))
