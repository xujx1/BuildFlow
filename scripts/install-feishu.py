"""Install the project-aware Feishu stdio MCP as a local Codex plugin."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
NAME='buildflow-feishu'
MARKET='buildflow-local'

def emit(path,data):
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')

def package(dest):
    version=json.loads((ROOT/'package.json').read_text())['version']
    plugin=dest/'plugins'/NAME
    bundle=plugin/'server'
    bundle.mkdir(mode=0o700,parents=True,exist_ok=True)
    for name in ['feishu_mcp.py','specs.py']:
        shutil.copyfile(ROOT/'client'/name,bundle/name)
    # Resolve the trusted code at packaging time. Only the data root follows
    # the workspace. Isolated mode prevents imports from the caller's project.
    init=('import runpy,sys,pathlib;'
          f'sys.path.insert(0,{str(bundle)!r});'
          'sys.argv=["buildflow-feishu","--root",str(pathlib.Path.cwd())];'
          'runpy.run_module("feishu_mcp",run_name="__main__")')
    emit(plugin/'.mcp.json',{'mcpServers':{'buildflow_feishu':{
        'command':sys.executable,'args':['-IB','-c',init],'tool_timeout_sec':300}}})
    emit(plugin/'.codex-plugin/plugin.json',dict(name=NAME,version=version,
        description='归档当前 BuildFlow 任务已审核的飞书文档，核验原型附件并检索项目知识。',
        mcpServers='./.mcp.json',author={'name':'BuildFlow'}))
    emit(dest/'.agents/plugins/marketplace.json',dict(name=MARKET,interface={'displayName':'BuildFlow'},
        plugins=[dict(name=NAME,source=dict(source='local',path='./plugins/'+NAME),
        policy=dict(installation='AVAILABLE',authentication='ON_INSTALL'),category='Developer Tools')]))
    return plugin

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check',action='store_true',help='Run an isolated MCP test without changing Codex settings')
    args=parser.parse_args()
    os.umask(0o077)
    version=json.loads((ROOT/'package.json').read_text())['version']
    dest=ROOT/'.local'/'feishu-plugin'/version
    if dest.resolve()!=dest:raise ValueError('Unexpected marketplace symlink')
    plugin=package(dest)
    cfg=json.loads((plugin/'.mcp.json').read_text())['mcpServers']['buildflow_feishu']
    messages=[dict(jsonrpc='2.0',id=1,method='initialize',params={'protocolVersion':'2025-06-18'}),
              dict(jsonrpc='2.0',id=2,method='tools/list')]
    result=subprocess.run([cfg['command'],*cfg['args']],cwd=dest,text=True,input=''.join(json.dumps(q)+'\n' for q in messages),
                          capture_output=True,check=True,timeout=15)
    init,listing=map(json.loads,result.stdout.splitlines())
    tools=listing['result']['tools']
    if init['result']['serverInfo']['name']!='buildflow-docs' or tools[0]['inputSchema']['properties']['artifact']['enum']:
        raise RuntimeError('Unexpected MCP scope')
    print('MCP ready:',', '.join(t['name'] for t in tools),flush=True)
    if args.check:return
    if not shutil.which('lark-cli'):raise SystemExit('Install lark-cli and sign in as the personal user')
    subprocess.run(['codex','plugin','marketplace','add',str(dest)],check=True)
    subprocess.run(['codex','plugin','add',NAME+'@'+MARKET],check=True)

if __name__=='__main__':main()
