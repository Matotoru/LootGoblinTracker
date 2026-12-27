'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const cards=require('../reviewed_card_links.json').rows;
const pick=id=>cards.find(r=>r.id===id);
const card=pick('7dz9tk'),canonical=pick('1y5jiqk'),candidate=pick('collectible-card-023');
const aliases=cards.filter(r=>r.hashes[0]==='e1e95d20');
const sourceHash='bb37d528';

test('Exact card state and both counters from game table, typed objective and slot authority through actual watcher HTTP',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-cards-'));const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=require('../index').createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),progress=async()=>await (await fetch('http://127.0.0.1:'+addr.httpPort+'/api/progress')).json();let time=100;
  const write=async(slot,content)=>{const file=path.join(source,slot+'.sav');fs.writeFileSync(file,Buffer.isBuffer(content)?content:JSON.stringify({CodeSaveBlocks:content}));fs.utimesSync(file,++time,time);await srv.saveWatcher.scanNow();return progress();};
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl
from test_collectibles2_kenton import tables,K
card,canonical,alias=[int(k,16) for k in json.loads(sys.argv[3])]
def fixture(state,cnt,turned,stats=(),wrong=False,duplicate=False):
 d=tables({}, {card:(1,state,cnt,turned),canonical:(1,5,1,0),alias:(1,7,2,1)})
 if wrong:
  uk=d[K.K_U][K.K_KEYS]['$data'];ik=d[K.K_I][K.K_KEYS]['$data'];uf=d[K.K_U][K.K_FLAGS]['$data']
  i=uk.index(next(k for k in uk if 0x10000000<=k<0x10001000));j=ik.index(card);uk[i],ik[j]=ik[j],uk[i];uf[i]=5
 if duplicate:
  ik=d[K.K_I][K.K_KEYS]['$data'];ik[ik.index(canonical)]=card
 parts=[(K.SEC,synth.code_section(K.SEC,d))]
 if stats:parts.append((fl.STATS,synth.stats_section(stats)))
 return synth.container(parts)
def rows(n,owner='story000',kind='int32'):return [(kind,'numcollected',0x3207163f,owner,n)]
samples=[fixture(5,1,0,rows(3)),fixture(7,1,1,rows(0)),fixture(7,2,1,rows(18)),fixture(5,0,0),fixture(7,1,0),fixture(7,1,2),fixture(5,1,1),fixture(1,1,0),fixture(5,1,0,rows(2,'lucia'),wrong=True),fixture(5,1,0,rows(19)),fixture(5,1,0,rows(1)+rows(1)),fixture(5,1,0,rows(1,'story000','float')),fixture(5,1,0,rows(8),duplicate=True)]
print(json.dumps([base64.b64encode(x).decode() for x in samples]))
`;
  const files=JSON.parse(execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify([card.hashes[0],canonical.hashes[0],aliases[0].hashes[0]])],{encoding:'utf8'})).map(s=>Buffer.from(s,'base64'));
  const found=(p,id)=>p.reviewedCompletion.found.includes(id);
  const count=p=>p.extendedProgress?.cardSetsCompleted;
  for(let i=0;i<3;i++){const p=await write('one',files[i]);assert.equal(found(p,card.id),true);assert.equal(found(p,canonical.id),true);assert.equal(found(p,candidate.id),false);assert.ok(aliases.every(r=>found(p,r.id)));assert.equal(count(p),[3,0,18][i]);}
  for(let i=3;i<8;i++){const p=await write('one',files[i]);assert.equal(found(p,card.id),false);assert.equal(count(p),18,'Unavailable same-slot objective retains last exact count');}
  const wrong=await write('two',files[8]);assert.equal(found(wrong,card.id),false);assert.equal(count(wrong),undefined,'No cross-slot old objective');
  for(let i=9;i<12;i++){const p=await write('two',files[i]);assert.equal(found(p,card.id),true);assert.equal(count(p),undefined,'Malformed, nonintegral or duplicate objective rejected');}
  const slot=srv.saveWatcher.slotId,dup=await write('duplicate',files[12]);assert.equal(srv.saveWatcher.slotId,slot);assert.equal(srv.saveWatcher.importStatus,'error');assert.equal(count(dup),undefined);
  const plain=(table,unique=false)=>[{Name:'e4fcc5fa',Data:{[unique?'UniqueCollectibles':'InfiniteCollectibles']:table}}];
  for(const [tbl,positive,wrong] of [
    [{keys:[card.hashes[0]],stateFlags:[5],foundCounts:[1],turnedInCounts:[0]},true],
    [{keys:[card.hashes[0]],stateFlags:[7],foundCounts:[2],turnedInCounts:[1]},true],
    [{keys:[card.hashes[0]],stateFlags:[5],foundCounts:[1]},false],
    [{keys:[card.hashes[0]],foundCounts:[1],turnedInCounts:[0]},false],
    [{keys:[card.hashes[0]],stateFlags:[5],foundCounts:[1],turnedInCounts:[0]},false,true],
  ]){const p=await write('plain',plain(tbl,wrong));assert.equal(found(p,card.id),positive);assert.equal(count(p),undefined);}
});

test('Reviewed card alternatives and ambiguous mural/watch sites use exact physical binding only',()=>{
  const {loadOverlayPinsCatalog}=require('../live_action_matcher'),{bindReviewed,acceptsProgress}=require('../completion_links');
  const pins=loadOverlayPinsCatalog(),binding=bindReviewed(pins),progress=new Map();
  const hash=canonical.hashes[0];assert.equal(binding.bindings[canonical.id],hash);assert.equal(binding.bindings[candidate.id],'');assert.equal(binding.legacyBindings[canonical.id],hash);assert.equal(binding.legacyBindings[candidate.id],'');
  const typed={category:'collectibles',native_id:'0xB2C37E9607C2C225',collected:true};
  assert.equal(acceptsProgress(hash,{...typed,category:'discovery'},'runtime_hook',false),false);
  assert.equal(acceptsProgress(hash,typed,'runtime_hook',false),true);
  const muralPins=pins.filter(p=>p.c==='new-discoveries'),watched=pins.filter(p=>p.c==='watches'&&p.gh==='567a773d'&&p.id!=='1gyxzld');
  assert.equal(muralPins.length,5);assert.equal(watched.length,7);
  const exactMurals=binding.links.filter(r=>r.category==='murals');
  for(const h of [hash,aliases[0].hashes[0],...muralPins.map(p=>p.gh),'567a773d'])progress.set(h,{category:'collectibles',collected:true});
  const snapshot=binding.snapshot(progress,new Set());
  assert.ok(snapshot.found.includes(canonical.id));assert.ok(aliases.every(r=>snapshot.found.includes(r.id)));
  assert.ok(exactMurals.every(r=>snapshot.found.includes(r.id)));
  assert.ok(snapshot.found.includes('1gyxzld'),'New exact indexed Charlie location alone is eligible');
  for(const p of [candidate,...muralPins,...watched]){assert.equal(snapshot.bindings[p.id],'');assert.equal(snapshot.legacyBindings[p.id],'');assert.ok(!snapshot.found.includes(p.id));}
});
