"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createServer}=require('../index');

// Synthetic binary JSAV→embedded Python decoder→watcher→HTTP, not a game save.
test('Raw indexed STAT aliases and malformed values cannot publish or change active slot',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-strict-stats-'));
  const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,
    enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start();
  const base='http://127.0.0.1:'+addr.httpPort;
  const data=require('../reviewed_completion_links.json').rows;
  const range=data.find(r=>r.kind==='shootingRange'),drone=data.find(r=>r.kind==='drone');
  const script=String.raw`
import sys,json,base64,copy
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl
r,d=json.loads(sys.argv[3]);h=lambda s:int(s,16)
def make(m,rstate):
 return synth.stats_section([('u8','highestmedal',h(t),h(r['ownerHash']),m) for t in r['hashes']] + [('u8','completionstate',h(d['hashes'][0]),h(d['ownerHash']),rstate),('float','totalprogressmade',0,'story000',17.5)])
raw=make(2,1); doc=json.loads(raw); root=doc[fl.CODE][fl.key(fl.STATS)]; values='$0x450ce2f0'; group='$0x456ae73c'; index='$0x46be9d78'; owners='$0xe93457ea'
mutants=[]
def mutate(fn):
 x=copy.deepcopy(doc);fn(x[fl.CODE][fl.key(fl.STATS)]);mutants.append(json.dumps(x).encode())
mutate(lambda x:x[group][values].__setitem__(0,2.0))
mutate(lambda x:x[group][values].__setitem__(-1,1.0))
mutate(lambda x:x[owners].__setitem__(0,x[owners][0]+2**32))
mutate(lambda x:x[group][values].__setitem__(0,True))
mutate(lambda x:x[group][index].__setitem__(0,0.0))
mutate(lambda x:x[group][index].__setitem__(0,-1))
value_token=json.dumps(root[group][values],separators=(',',':')).encode();pattern=('"'+values+'":').encode()+value_token
assert pattern in raw; mutants.append(raw.replace(pattern,pattern+b','+pattern,1))
print(json.dumps([base64.b64encode(synth.container([(fl.STATS,x)])).decode() for x in [raw,make(0,0),*mutants]]))
`;
  const files=JSON.parse(execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify([range,drone])],{encoding:'utf8'})).map(b=>Buffer.from(b,'base64'));
  let time=100;
  async function write(slot,file){
    const testFile=path.join(source,slot+'.sav');fs.writeFileSync(testFile,file);fs.utimesSync(testFile,++time,time);
    await srv.saveWatcher.scanNow();return (await fetch(base+'/api/progress')).json();
  }
  async function check(progress,positive){
    for(const id of [range.id,drone.id])assert.equal(progress.reviewedCompletion.found.includes(id),positive);
    const pins=(await (await fetch(base+'/api/overlay/pins?full=1')).json()).pins;
    for(const id of [range.id,drone.id])assert.equal(pins.find(p=>p.id===id).f,positive?1:0);
  }
  await check(await write('one',files[0]),true);
  const slot=srv.saveWatcher.slotId;
  for(const file of files.slice(2)){await check(await write('one',file),true);assert.equal(srv.saveWatcher.importStatus,'error');}
  await check(await write('one',files[1]),false);
  for(const [i,file] of files.slice(2).entries()){
    await check(await write('other-'+i,file),false);assert.equal(srv.saveWatcher.slotId,slot);assert.equal(srv.saveWatcher.importStatus,'error');
  }
  await check(await write('real-new',files[0]),true);
  assert.notEqual(srv.saveWatcher.slotId,slot);
});


test('Raw indexed collectible hash masking and malformed flags cannot publish in current/new slots',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-strict-collectibles-'));
  const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,
    enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start();
  const base='http://127.0.0.1:'+addr.httpPort;
  const script=String.raw`
import sys,json,base64,copy
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth
from test_collectibles2_kenton import tables,K
reward=K.SCAN146[0]; independent=K.SCAN146[1]
# Entire documented native layout, including the legitimate duplicated
# meteorite key, plus a separate positive control.
base=tables({reward:(1,5),independent:(1,5)},{})
clear=tables({independent:(1,5)},{})
pos=base[K.K_U][K.K_KEYS]['$data'].index(reward)
raw=synth.code_section(K.SEC,base);mutants=[]
def mutate(fn):
 d=copy.deepcopy(base);fn(d);mutants.append(synth.code_section(K.SEC,d))
mutate(lambda x:x[K.K_U][K.K_KEYS]['$data'].__setitem__(pos,reward+2**32))
mutate(lambda x:x[K.K_U][K.K_FLAGS]['$data'].__setitem__(pos,5.0))
mutate(lambda x:x[K.K_U][K.K_FLAGS]['$data'].__setitem__(pos,True))
mutate(lambda x:x[K.K_I][K.K_COUNT]['$data'].__setitem__(0,1.0))
mutate(lambda x:x[K.K_U][K.K_FLAGS]['$data'].pop())
mutate(lambda x:x.update({'UniqueCollectibles':{}}))
pattern=('"'+K.K_FLAGS+'":'+json.dumps(base[K.K_U][K.K_FLAGS],separators=(',',':'))).encode()
assert pattern in raw; mutants.append(raw.replace(pattern,pattern+b','+pattern,1))
print(json.dumps({'files':[base64.b64encode(synth.container([(K.SEC,x)])).decode() for x in [raw,synth.code_section(K.SEC,clear),*mutants]],'reward':format(reward,'08x'),'independent':format(independent,'08x')}))
`;
  const built=JSON.parse(execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'}));
  const files=built.files.map(x=>Buffer.from(x,'base64'));
  let time=100;
  async function write(slot,file){
    const testFile=path.join(source,slot+'.sav');fs.writeFileSync(testFile,file);fs.utimesSync(testFile,++time,time);
    await srv.saveWatcher.scanNow();return (await fetch(base+'/api/progress')).json();
  }
  function check(progress,positive){
    assert.equal(progress.items.some(i=>i.hash===built.reward),positive);
    assert.equal(progress.items.some(i=>i.hash===built.independent),true);
    assert.equal(progress.items.some(i=>i.hash==='bb37d528'),false);
  }
  check(await write('one',files[0]),true);
  const slot=srv.saveWatcher.slotId;
  for(const file of files.slice(2)){check(await write('one',file),true);assert.equal(srv.saveWatcher.importStatus,'error');}
  check(await write('one',files[1]),false);
  for(const [i,file] of files.slice(2).entries()){
    check(await write('other-'+i,file),false);assert.equal(srv.saveWatcher.slotId,slot);assert.equal(srv.saveWatcher.importStatus,'error');
  }
  check(await write('real-new',files[0]),true);assert.notEqual(srv.saveWatcher.slotId,slot);
});
