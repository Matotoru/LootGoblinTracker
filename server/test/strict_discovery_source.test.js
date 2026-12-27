'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createServer}=require('../index');

// Same game-written compendium structure and actual current pin identities,
// entirely synthetic fixtures; malformed authoritative source must not
// publish any partial result or switch the last verified active slot.
test('Indexed and plaintext discovery duplicates, type aliases and negative flags are rejected',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-bad-discovery-'));
  const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,
    enableAutoPluginSync:false,savePollIntervalMs:60000,configPath:path.join(root,'config.json'),
    calibrationPath:path.join(root,'calibration.json'),host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),base='http://127.0.0.1:'+addr.httpPort;
  assert.ok((await (await fetch(base+'/api/data/extended')).json()).ok);
  const script=String.raw`
import sys,json,base64,copy
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl,compendium as cp
P,A=0x218a42c8,0x3c1dae67
anchor=(fl.STATS,synth.stats_section([('int32','studied','animals','story000',1)]))
def group(kind,hs,flags): return {cp.K_TYPE:kind,cp.K_NAMES:{'$data':hs},cp.K_FLAGS:{'$data':flags}}
def case(rows): return synth.code_section(cp.SEC,{cp.K_LIST:rows})
def indexed(rows): return synth.container([anchor,(cp.SEC,case(rows))])
def plain_section(rows):
 return {'Name':'dbf71c51','Data':{'Discoverables':[
  {'DiscoverableType':g[cp.K_TYPE],'NameHashes':g[cp.K_NAMES],'Flags':g[cp.K_FLAGS]} for g in rows]}}
def plain(rows):return json.dumps({'CodeSaveBlocks':[plain_section(rows)]},separators=(',',':')).encode()
positive=[group(3,[P],[1]),group(1,[A],[3])]
negative=[group(3,[P],[0]),group(1,[A],[0])]
# Both orderings, duplicates even identical, duplicate group kinds, raw
# hash aliases, Boolean/decimal/negative/oversized flag and invalid columns.
bad=[
 [group(3,[P,P],[1,0]),group(1,[A,A],[1,0])],
 [group(3,[P,P],[0,1]),group(1,[A,A],[0,1])],
 [group(3,[P,P],[1,1]),group(1,[A],[1])],
 [*positive,group(3,[P],[0])],
 [group(3,[P+2**32],[1]),group(1,[A],[1])],
 [group(3.0,[P],[1]),group(1.0,[A],[1])],
 [group(3,[P],[1.0]),group(1,[A],[1])],
 [group(3,[P],[-1]),group(1,[A],[-1])],
 [group(3,[P],[2**32+1]),group(1,[A],[1])],
 [group(3,[P],[True]),group(1,[A],[1])],
 [group(3,[P,P],[1]),group(1,[A],[1])],
 [group(3,[P,A],[1,1]),group(1,[A,A],[1,0])],
]
# Distinct known kinds can legitimately reuse the same numeric name. Only
# exact per-kind identities count and no cross-kind duplicate is inferred.
valid_cross=[group(3,[P,A],[1,1]),group(1,[P,A],[1,1])]
i=[indexed(positive),indexed(negative),indexed(valid_cross),*[indexed(x) for x in bad]]
r=case(positive); token=b'"'+cp.K_FLAGS.encode()+b'":{"$data":[1]}'
assert token in r
i.extend([synth.container([anchor,(cp.SEC,r),(cp.SEC,case(negative))]),
          synth.container([anchor,(cp.SEC,r.replace(token,token+b','+token,1))])])
p=[plain(positive),plain(negative),plain(valid_cross),*[plain(x) for x in bad]]
raw=plain(positive); token=b'"Flags":{"$data":[1]}';assert token in raw
p.extend([json.dumps({'CodeSaveBlocks':[plain_section(positive),plain_section(negative)]}).encode(),
          raw.replace(token,token+b','+token,1)])
# Plain legacy aliases are permitted individually but their simultaneous
# presence is ambiguous. Signed and hex names for the same key are duplicate.
alias=plain_section(positive);alias['Data']['Data']=alias['Data']['Discoverables']
p.extend([json.dumps({'CodeSaveBlocks':[alias]}).encode(),
          plain([group(3,[P,format(P,'08x')],[1,0]),group(1,[A],[1])])])
print(json.dumps({'indexed':[base64.b64encode(x).decode() for x in i],
                  'plain':[base64.b64encode(x).decode() for x in p]}))
`;
  const cases=JSON.parse(execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),
    path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'}));
  let time=100;
  async function write(slot,file){
    const target=path.join(source,slot+'.sav');fs.writeFileSync(target,Buffer.from(file,'base64'));
    fs.utimesSync(target,++time,time);await srv.saveWatcher.scanNow();
    return (await (await fetch(base+'/api/progress')).json());
  }
  async function check(progress,found){
    assert.equal(progress.extendedProgress.standouts.includes('218a42c8'),found);
    assert.equal(progress.extendedProgress.animals.includes('3c1dae67'),found);
    const pins=(await (await fetch(base+'/api/overlay/pins?full=1')).json()).pins;
    for(const id of ['standout-vehicle-001','hunting-013'])assert.equal(pins.find(p=>p.id===id).f,found?1:0,id);
  }
  for(const [format,files] of Object.entries(cases)){
    await check(await write(format,files[0]),true);
    const slot=srv.saveWatcher.slotId;
    for(const file of files.slice(3)){
      await check(await write(format,file),true);
      assert.equal(srv.saveWatcher.importStatus,'error');assert.equal(srv.saveWatcher.slotId,slot);
    }
    await check(await write(format,files[1]),false);
    for(const [i,file] of files.slice(3).entries()){
      await check(await write(format+'-other-'+i,file),false);
      assert.equal(srv.saveWatcher.importStatus,'error');assert.equal(srv.saveWatcher.slotId,slot);
    }
    await check(await write(format+'-valid-cross',files[2]),true);
    assert.notEqual(srv.saveWatcher.slotId,slot);
  }
});
