'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const rows=require('../reviewed_watch_supplement.json').rows;
const ids=rows.map(r=>r.id),hashes=rows.map(r=>r.hashes[0]);
const ashore='1gyxzld',ashoreHash='567a773d';
test('Three reviewed watches require UniqueCollectibles flag5 through actual Full save watcher and HTTP',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-watches-')),source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=require('../index').createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),progress=async()=>await (await fetch('http://127.0.0.1:'+addr.httpPort+'/api/progress')).json();let time=100;
  const write=async(slot,content)=>{const file=path.join(source,slot+'.sav');fs.writeFileSync(file,Buffer.isBuffer(content)?content:JSON.stringify({CodeSaveBlocks:content}));fs.utimesSync(file,++time,time);await srv.saveWatcher.scanNow();return progress();};
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth
from test_collectibles2_kenton import tables,K
keys=[int(h,16) for h in json.loads(sys.argv[3])]
def pack(data):return synth.container([(K.SEC,synth.code_section(K.SEC,data))])
def fixture(flags,wrong=False,duplicate=False):
 d=tables({h:(1,v) for h,v in zip(keys,flags)})
 uk=d[K.K_U][K.K_KEYS]['$data'];uf=d[K.K_U][K.K_FLAGS]['$data']
 ik=d[K.K_I][K.K_KEYS]['$data'];inf=d[K.K_I][K.K_FLAGS]['$data'];cnt=d[K.K_I][K.K_COUNT]['$data']
 if wrong:
  for i,h in enumerate(keys):
   j=uk.index(h);uk[j],ik[i]=ik[i],uk[j];inf[i]=5;cnt[i]=1;uf[j]=0
 if duplicate:uk[uk.index(keys[1])]=keys[0]
 return pack(d)
cases=[fixture([5,0,0]),fixture([0,5,0]),fixture([0,0,5]),fixture([5,5,5]),fixture([7,1,2]),fixture([5,5,5],wrong=True),fixture([5,5,5],duplicate=True)]
print(json.dumps([base64.b64encode(x).decode() for x in cases]))
`;
  const files=JSON.parse(execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify(hashes)],{encoding:'utf8'})).map(b=>Buffer.from(b,'base64'));
  const allPins=require('../live_action_matcher').loadOverlayPinsCatalog();
  const aliases=allPins.filter(p=>p.c==='watches'&&p.gh===ashoreHash&&p.id!==ashore).map(p=>p.id);assert.equal(aliases.length,7);
  const check=(p,expected)=>{assert.deepEqual(ids.map(id=>p.reviewedCompletion.found.includes(id)),expected);assert.ok(aliases.every(id=>!p.reviewedCompletion.found.includes(id)&&p.reviewedCompletion.bindings[id]===''));};
  for(let i=0;i<3;i++)check(await write('one',files[i]),[0,1,2].map(n=>n===i));
  check(await write('one',files[3]),[true,true,true]);check(await write('one',files[4]),[false,false,false]);
  check(await write('two',files[5]),[false,false,false]);const slot=srv.saveWatcher.slotId;
  check(await write('malformed',files[6]),[false,false,false]);assert.equal(srv.saveWatcher.slotId,slot);assert.equal(srv.saveWatcher.importStatus,'error');
  const plain=(table,unique=true)=>[{Name:'e4fcc5fa',Data:{[unique?'UniqueCollectibles':'InfiniteCollectibles']:table}}];
  for(const [tbl,positive,unique] of [
    [{keys:hashes,stateFlags:[5,5,5]},true,true],
    [{keys:hashes,stateFlags:[7,7,7]},false,true],
    [{keys:hashes,foundCounts:[1,1,1]},false,true],
    [{keys:hashes,stateFlags:[5,5,5],foundCounts:[1,1,1]},false,false],
  ])check(await write('plain',plain(tbl,unique)),[positive,positive,positive]);
});
test('Exact reviewed watch aliases, stable explicit corrections, and typed ingress remain separate',()=>{
  const {loadOverlayPinsCatalog}=require('../live_action_matcher'),{bindReviewed,acceptsProgress}=require('../completion_links');
  const pins=loadOverlayPinsCatalog(),b=bindReviewed(pins);
  assert.equal(b.links.filter(r=>ids.includes(r.id)).length,3);
  assert.equal(b.bindings[ashore],ashoreHash);assert.equal(b.legacyBindings[ashore],ashoreHash);
  const others=pins.filter(p=>p.c==='watches'&&p.gh===ashoreHash&&p.id!==ashore);assert.equal(others.length,7);
  for(const p of others){assert.equal(b.bindings[p.id],'');assert.equal(b.legacyBindings[p.id],'');}
  const typed={category:'collectibles',native_id:'0xB2C37E9607C2C225',collected:true};
  assert.equal(acceptsProgress(ashoreHash,typed,'runtime_hook',false),true);
  assert.equal(acceptsProgress(ashoreHash,{...typed,category:'discovery'},'runtime_hook',false),false);
  assert.equal(acceptsProgress(ashoreHash,{...typed,native_id:'0x1'},'runtime_hook',false),false);
  const progress=new Map([[ashoreHash,typed]]),found=b.snapshot(progress,new Set()).found;
  assert.ok(found.includes(ashore));assert.ok(others.every(p=>!found.includes(p.id)));
  for(const row of rows)for(const delta of [{nativeKey:'fake'},{hashes:['00000001']},{sourceXYZ:[0,0,0]},{gameKey:'fake'},{scope:'unique'},{rule:'count-only'}]){
    assert.equal(bindReviewed(pins,[{...row,...delta}]).links.length,0);
  }
});
