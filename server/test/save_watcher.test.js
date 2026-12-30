'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { loadDataCatalog } = require('../catalog');
const { parseVodkaManifest, VodkaSaveWatcher } = require('../save_watcher');

async function saveFixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-save-sections-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const source=path.join(root,'saves'); fs.mkdirSync(source);
  const srv=require('../index').createServer({
    rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,enableAutoPluginSync:false,
    configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
  });
  const addr=await srv.start();
  t.after(()=>srv.stop());
  const progress=async()=> (await fetch('http://127.0.0.1:'+addr.httpPort+'/api/progress')).json();
  let time=100;
  async function write(slot,blocks,dir=source) {
    const file=path.join(dir,slot+'.sav');
    fs.writeFileSync(file,Buffer.isBuffer(blocks)?blocks:JSON.stringify({CodeSaveBlocks:blocks}));
    fs.utimesSync(file,++time,time);
    await srv.saveWatcher.scanNow();
    return progress();
  }
  return {write,progress,root,addr,watcher:srv.saveWatcher,srv};
}

const discoveries=(...groups)=>({Name:'dbf71c51',Data:{Discoverables:groups}});
const group=(kind,...ids)=>({DiscoverableType:kind,NameHashes:ids,Flags:ids.map(()=>1)});
const table=(...keys)=>({keys,stateFlags:keys.map(()=>5)});
const collectibles=Data=>({Name:'e4fcc5fa',Data});
const hashes=p=>p.items.map(i=>i.hash).sort();

function hoopSaves() {
  const script=`
import sys,json,base64
sys.path[:0]=sys.argv[1:3]
import synth,featurelib as fl
def snapshot(n, scored):
    rows=[('bool','hoopscored','basketballhoop'+str(i),'story000',i in scored) for i in range(n)]
    rows.append(('float','totalprogressmade','story','story000',float(n)))
    return base64.b64encode(synth.container([(fl.STATS,synth.stats_section(rows))])).decode()
print(json.dumps([snapshot(100,[]),snapshot(100,[2]),snapshot(99,[]),snapshot(100,[65])]))
`;
  return JSON.parse(require('node:child_process').execFileSync('python',
    ['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'}))
    .map(s=>Buffer.from(s,'base64'));
}

async function hoopFixture(t) {
  const f=await saveFixture(t);
  const socket=require('node:dgram').createSocket('udp4');
  t.after(()=>socket.close());
  const send=async(ts,scored=true,extra={})=>{
    const packet={type:'hoop_score_update',owner_hash:'0x5B5EEFFE',qualifier:'0xF0878AEC',
      native_id:'0x518C0B70EE4A192D',scored,ts,...extra};
    const received=require('node:events').once(f.srv.udpSocket,'message');
    socket.send(JSON.stringify(packet),f.addr.udpPort,'127.0.0.1');
    await received;
  };
  const check=async expected=>{
    const p=await f.progress();
    const ids=p.items.filter(x=>x.itemType==='scored_hoop').map(x=>x.pinId).sort();
    assert.deepEqual(ids,expected);
    assert.deepEqual(p.reviewedCompletion.found.filter(id=>id.startsWith('basketball-')).sort(),expected);
    const overlay=await (await fetch('http://127.0.0.1:'+f.addr.httpPort+'/api/overlay/pins?full=1')).json();
    assert.deepEqual(overlay.pins.filter(x=>x.c==='hoops'&&x.f).map(x=>x.id).sort(),expected);
  };
  return {...f,send,check};
}

test('hoop reconciliation keeps a live basket through an incomplete vector and respects a full rewind',async t=>{
  const [zero,other,partial]=hoopSaves();
  const {write,send,check}=await hoopFixture(t);
  await write('a',other);
  await check(['basketball-005']);
  await send(Date.now());
  await check(['basketball-002','basketball-005']);
  await write('a',partial);
  await check(['basketball-002','basketball-005']);
  await write('a',zero);
  await check([]);
});

test('hoop reconciliation fences replay after a fresh save and orders native updates per qualifier',async t=>{
  const [zero,,,made]=hoopSaves();
  const {write,send,check}=await hoopFixture(t);
  await write('a',made);
  await check(['basketball-002']);
  const old=Date.now()-1;
  await write('a',zero);
  await check([]);
  await send(old);
  await check([]);
  const ts=Date.now();
  await send(ts+60000);
  await send(ts,true,{owner_hash:'0x00000000'});
  await send(ts,true,{qualifier:'0x12345678F0878AEC'});
  await check([]);
  await send(ts);
  await send(ts-1,false);
  await send(ts-1,true,{qualifier:'0x'+require('../live_action_matcher').joaat32Hex('basketballhoop2')});
  await check(['basketball-002','basketball-005']);
});

test('hoop reconciliation orders a pre-copy score and a full rewind in the same clock millisecond',async t=>{
  const [zero,other]=hoopSaves();
  const {write,send,check}=await hoopFixture(t);
  await write('a',other);
  const ts=Date.now();
  t.mock.method(Date,'now',()=>ts);
  await send(ts);
  await check(['basketball-002','basketball-005']);
  await write('a',zero);
  await check([]);
});

test('hoop reconciliation distinguishes an unchanged re-read and packets arriving during parsing',async t=>{
  const [zero,other]=hoopSaves();
  const {write,send,watcher,check,progress}=await hoopFixture(t);
  await write('a',zero);
  await send(Date.now());
  await check(['basketball-002']);
  await watcher.refreshSave();
  await check(['basketball-002']);
  const parse=watcher._parserDaemon.parse.bind(watcher._parserDaemon);
  watcher._parserDaemon.parse=async(...args)=>{
    await send(Date.now());
    return parse(...args);
  };
  await write('a',other);
  await check(['basketball-002','basketball-005']);
  assert.deepEqual((await progress()).extendedProgress.scoredHoops,[2],'complete checklist remains save-only');
  watcher._parserDaemon.parse=parse;
  await write('b',zero);
  await check([]);
});

test('hoop reconciliation discards indexed score evidence when the same slot switches export format',async t=>{
  const [,,,made]=hoopSaves();
  const {write,check}=await hoopFixture(t);
  const a=await write('a',made);
  await check(['basketball-002']);
  const plain=await write('a',[discoveries(group(3))]);
  assert.equal(plain.slotId,a.slotId);
  assert.equal(plain.extendedProgress.scoredHoops,undefined);
  await check([]);
});

test('Full indexed tables distinguish unavailable readers from explicit empty results', async t=>{
  const {write}=await saveFixture(t);
  const script=`
import sys,json
sys.path.insert(0,sys.argv[1])
sys.path.insert(0,sys.argv[2])
import save_parser_bridge as bridge, synth, compendium as cp,featurelib as fl
from test_collectibles2_kenton import tables,K
def section(kind,rows):
    return (kind,synth.code_section(kind,rows))
def discovery(kind,keys):
    return section(cp.SEC,{cp.K_LIST:[{cp.K_TYPE:kind,cp.K_NAMES:{"$data":keys},cp.K_FLAGS:{"$data":[1]*len(keys)}}]})
def animals(keys):
    return discovery(1,keys)
def coll(done):
    return section(K.SEC,tables({K.SCAN146[0]:(1,5)} if done else {}))
stats=(fl.STATS,synth.stats_section([('int32','studied','animals','story000',1)]))
box=section(0x5399d3f4,{"$0x1abb83d2":[{"$0x00e97e62":{"$data":"0x1beed6bac0323ac3"},"$0x0c928991":{"$x":-4097.077,"$y":7168.524,"$z":73.891}}]})
samples=[[stats,coll(True),animals([12]),box],[stats,animals([13]),section(0x5399d3f4,{})],[stats,coll(False),section(0x5399d3f4,{"$0x1abb83d2":[]})],[stats,animals([])]]
import garage
from test_sidemissions import build,DUAL,MISSION
from test_fog_leave import start,save as fogsave,fog
from test_guns_copy_recipes import build_inventory,guns
def inventory(lucia,jason):
    def character(who,key):
        if key is None:
            return {}
        return build_inventory(who,[(key,0,'container',0,0,[])] if key else [])
    return section(garage.SEC_INV,{guns.K_INVS:[character("lucia",lucia),character("jason",jason)]})
samples += [[],[stats,discovery(3,[0x757c3544,0xc1e908d2]),inventory(0x520e3438,0xb45b016e)],
            [stats,discovery(5,[0x5dd5e66d])],[stats,discovery(3,[]),inventory(None,0)],
            [stats,discovery(5,[]),inventory(0,0)]]
samples += [list(synth.sections(build(records=[(DUAL,3),(MISSION,2)])).items()),
            list(synth.sections(start()).items()),[animals([23])],
            list(synth.sections(build()).items()),list(synth.sections(fogsave([],visited=())).items())]
samples += [[stats,animals([24]),section(fog.SEC,{})],
            [(fl.STATS,synth.stats_section([('float','totalprogressmade',0,'story000',0.0)])),
             animals([25]),section(fog.SEC,{})]]
samples.append([animals([26]),*synth.sections(fogsave([],rows=False)).items()])
def fixture(s):
    missing={garage.SEC_INV,cp.SEC,K.SEC}-{x[0] for x in s}
    return synth.container(s+[section(k,{}) for k in sorted(missing)])
import base64
print(json.dumps([base64.b64encode(fixture(s)).decode() for s in samples]))
`;
  const files=JSON.parse(require('node:child_process').execFileSync('python',
    ['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests')],
    {encoding:'utf8',stdio:['ignore','pipe','pipe']})).map(s=>Buffer.from(s,'base64'));
  const a=await write('a',files[0]);
  assert.equal(hashes(a).length,2);
  assert.ok(hashes(a).includes('yellow-loot-box-790'));
  assert.deepEqual(a.extendedProgress.animals,['0000000c']);
  const b=await write('a',files[1]);
  assert.deepEqual(b.extendedProgress.animals,['0000000d']);
  assert.deepEqual(hashes(b),hashes(a));
  const c=await write('a',files[2]);
  assert.deepEqual(hashes(c),[]);
  assert.deepEqual(c.extendedProgress.animals,['0000000d']);
  assert.deepEqual(c.extendedProgress.collection.animals.map(r=>r.id),['0000000d']);
  const d=await write('a',files[3]);
  assert.deepEqual(d.extendedProgress.animals,[]);
  await write('a',files[0]);
  const shell=await write('b',files[4]);
  assert.equal(shell.slotId,a.slotId);
  assert.deepEqual(hashes(shell),hashes(a));
  const other=await write('b',files[1]);
  assert.deepEqual(hashes(other),[]);
  const initial=await write('b',files[5]);
  assert.deepEqual(initial.extendedProgress.standouts,['757c3544']);
  assert.ok(initial.extendedProgress.weapons.includes('b45b016e'));
  const partial=await write('b',files[6]);
  assert.deepEqual(partial.extendedProgress.standouts,['757c3544']);
  assert.ok(hashes(partial).includes('c1e908d2'));
  assert.ok(partial.extendedProgress.weapons.includes('b45b016e'));
  assert.ok(partial.extendedProgress.weapons.includes('5dd5e66d'));
  const cleared=await write('b',files[7]);
  assert.deepEqual(cleared.extendedProgress.standouts,[]);
  assert.ok(!hashes(cleared).includes('c1e908d2'));
  assert.deepEqual(cleared.extendedProgress.weapons.sort(),['520e3438','5dd5e66d']);
  assert.deepEqual((await write('b',files[8])).extendedProgress.weapons,[]);
  const story=await write('b',files[9]);
  assert.equal(story.extendedProgress.story[0].title,'Thrillbillies');
  assert.equal(story.extendedProgress.sideMissions.length,2);
  const regions=await write('b',files[10]);
  assert.ok(regions.exploredRegions.visited.length);
  assert.equal(story.checklist.checklist.overall.stored,50);
  assert.deepEqual(regions.checklist,story.checklist);
  const animalOnly=await write('b',files[11]);
  assert.deepEqual(animalOnly.extendedProgress.story,story.extendedProgress.story);
  assert.deepEqual(animalOnly.extendedProgress.sideMissions,story.extendedProgress.sideMissions);
  assert.deepEqual(animalOnly.exploredRegions.visited,regions.exploredRegions.visited);
  assert.deepEqual(animalOnly.checklist,regions.checklist);
  const badFog=await write('b',files[14]);
  assert.deepEqual(badFog.extendedProgress.animals,['00000018']);
  assert.deepEqual(badFog.exploredRegions,regions.exploredRegions);
  assert.equal(badFog.checklist.counts.animals,1);
  assert.equal(badFog.checklist.checklist.overall.stored,50);
  const zero=await write('b',files[15]);
  assert.equal(zero.checklist.checklist.overall.stored,0);
  assert.equal(zero.checklist.counts.animals,1);
  const noStats=await write('b',files[16]);
  assert.deepEqual(noStats.exploredRegions.visited.map(r=>r.slug).sort(),['keylento','shoelesskeys']);
  assert.equal(noStats.exploredRegions.revealedCells,0);
  const reset=await write('b',files[12]);
  assert.deepEqual(reset.extendedProgress.story,[]);
  assert.deepEqual(reset.extendedProgress.sideMissions,[]);
  assert.deepEqual((await write('b',files[13])).exploredRegions.visited,[]);
  const empty=await write('c',files[11]);
  assert.equal(empty.checklist.checklist,null);
  assert.deepEqual(empty.exploredRegions.visited,[]);
});

test('Full replaces only supplied plaintext tables, including explicit clears, within one slot', async t=>{
  const {write}=await saveFixture(t);
  const a=await write('a',[collectibles({UniqueCollectibles:table('00000001'),InfiniteCollectibles:table('00000002')}),
    discoveries(group(3,'aae49679'),group(1,'00000009'))]);
  assert.deepEqual(hashes(a),['00000001','00000002','aae49679']);
  const b=await write('a',[collectibles({bc515b02:table('00000003')}),discoveries(group(3))]);
  assert.deepEqual(hashes(b),['00000002','00000003']);
  assert.deepEqual(b.extendedProgress.animals,['00000009']);
  assert.deepEqual(b.extendedProgress.collection.vehicles,[]);
  assert.deepEqual(b.extendedProgress.collection.animals.map(r=>r.id),['00000009']);
  const c=await write('a',[collectibles({a474d047:table()})]);
  assert.deepEqual(hashes(c),['00000003']);
  assert.deepEqual(c.extendedProgress.animals,['00000009']);
  const d=await write('b',[collectibles({a474d047:table('00000004')})]);
  assert.notEqual(d.slotId,a.slotId);
  assert.deepEqual(hashes(d),['00000004']);
  assert.deepEqual(d.extendedProgress.animals,[]);
});

test('Full refuses unknown-only and incomplete tables without switching slots or importing prefixes', async t=>{
  const {write}=await saveFixture(t);
  const a=await write('a',[discoveries(group(3,'aae49679'))]);
  const unknown={Name:'12341234',Data:{UniqueCollectibles:table('00000005')}};
  for(const record of [unknown,{Data:{UniqueCollectibles:table()}},{Name:'12341234',Data:{FlagState:[]}},
    collectibles({bc515b02:table(4294967297)}),collectibles({bc515b02:table('1_1')}),
    collectibles({bc515b02:{keys:[1],stateFlags:[0.5]}}),
    discoveries({...group(3,'c1e908d2','11223344'),Flags:[1]}),
    discoveries({DiscoverableType:3,NameHashes:['aae49679']}),discoveries({...group(3),Flags:'bad'}),
    collectibles({bc515b02:{keys:['00000001']}})]) {
    const p=await write('b',[record]);
    assert.equal(p.slotId,a.slotId);
    assert.deepEqual(hashes(p),['aae49679']);
  }
  const b=await write('b',[unknown,discoveries({...group(3,'aae49679'),Flags:[0]})]);
  assert.notEqual(b.slotId,a.slotId);
  assert.deepEqual(hashes(b),[]);
});

test('Full respects VISE uptime, clock rollback and slot identity independently',async t=>{
  const {srv,watcher}=await saveFixture(t);
  const epoch=Date.now();
  const clock=t.mock.method(Date,'now',()=>epoch);
  watcher.resetSlot('a');
  watcher.resetSlot('b');
  const send=(item_hash,ts,extra={})=>srv.udpSocket.emit('message',Buffer.from(JSON.stringify({
    type:'progress_update',source:'runtime_hook',native_id:'0x1234',category:'collectibles',item_hash,ts,...extra
  })),{address:'127.0.0.1'});
  send('abc00001',epoch-1);
  send('abc00002',5132);
  send('abc00003',5133,{slotId:'a'});
  send('abc00004',epoch);
  clock.mock.mockImplementation(()=>epoch-60000);
  send('abc00005',epoch-60000);
  send('abc00006',epoch-1);
  send('abc00007',epoch-60000,{slotId:'a'});
  clock.mock.restore();
  assert.deepEqual(hashes(srv.getProgressSnapshot()),['abc00002','abc00004','abc00005']);
});

test('sender order fences delayed loot and strict flags across same-millisecond slot changes', async t=>{
  const {srv,addr,write,root,progress}=await saveFixture(t);
  const socket=require('node:dgram').createSocket('udp4');
  t.after(()=>socket.close());
  const ts=Date.now();
  t.mock.method(Date,'now',()=>ts);
  const sender_id='0123456789abcdef0123456789abcdef';
  const restarted='abcdef0123456789abcdef0123456789';
  const send=async(sender_seq,body)=>{
    const received=require('node:events').once(srv.udpSocket,'message');
    socket.send(JSON.stringify({sender_id,sender_seq,ts,...body}),addr.udpPort,'127.0.0.1');
    await received;
  };
  const box={type:'live_action_pickup',action:'object_already_looted',subcats:['yellow-loot-boxes'],
    x:-4069.7,y:7404.1,z:27.9,radius:4,model:0xc0323ac3};
  const stunt={type:'progress_update',source:'runtime_hook',native_id:'0x37FD10C1898043D5',
    category:'stunts',item_hash:'0x00000000F8008CF3',completion_state:1};
  const hoop={type:'hoop_score_update',owner_hash:'0x5B5EEFFE',qualifier:'0xF0878AEC',
    native_id:'0x518C0B70EE4A192D',scored:true};
  const a=await write('a',[discoveries(group(3))]);
  await send(2,box);
  await send(4,{type:'telemetry',x:10,y:15});
  const first=await progress();
  assert.ok(hashes(first).includes('yellow-loot-box-221'));
  assert.equal(first.lastTelemetry.sender_id,undefined);
  assert.equal(first.lastTelemetry.sender_seq,undefined);
  const b=await write('b',[discoveries(group(3))]);
  assert.notEqual(a.slotId,b.slotId);
  await send(2,box); // duplicate
  await send(1,stunt); // missed until now, known to predate telemetry 4
  await send(3,hoop);
  assert.deepEqual(hashes(await progress()),[]);
  const history=()=>JSON.parse(fs.readFileSync(path.join(root,'live-action-progress.json'),'utf8'));
  assert.ok(history()[a.slotId]['yellow-loot-box-221']);
  assert.equal(history()[b.slotId],undefined);
  // A higher telemetry sequence in this slot does not supersede unseen pickups.
  await send(8,{type:'telemetry',x:10,y:15});
  await send(6,stunt);
  await send(5,box);
  await send(1,{...hoop,sender_id:restarted});
  assert.deepEqual(hashes(await progress()),['basketball-002','f8008cf3','yellow-loot-box-221']);
  assert.ok(history()[b.slotId]['yellow-loot-box-221']);
  await write('c',[discoveries(group(3))]);
  await send(7,box);
  await send(1,{...hoop,sender_id:restarted});
  await send(9,{...stunt,slotId:a.slotId});
  await send(0,box);
  await send(10,{...box,sender_id:undefined});
  await send(undefined,box);
  await send(1.5,stunt);
  await send(10,{...stunt,sender_id:'invalid'});
  assert.deepEqual(hashes(await progress()),[]);
  // Explicit source resets also fence the previous stream before a new
  // folder has any selected slot. Untagged VISE uptime stays compatible.
  await send(10,{type:'telemetry',x:11,y:16});
  const next=path.join(root,'alternate');
  fs.mkdirSync(next);
  await srv.saveWatcher.setDirectory(next);
  await send(9,box);
  await send(11,stunt);
  assert.deepEqual(hashes(await progress()),['f8008cf3']);
  await write('a',[discoveries(group(3))],next);
  await send(undefined,{...stunt,sender_id:undefined,ts:12345});
  assert.deepEqual(hashes(await progress()),['f8008cf3']);
});

test('Full rejects delayed progress from a prior slot, including pending and persisted pickups', async t=>{
  const {write,progress,root,addr,watcher}=await saveFixture(t);
  const socket=require('node:dgram').createSocket('udp4');
  t.after(()=>socket.close());
  const send=msg=>new Promise((resolve,reject)=>socket.send(JSON.stringify(msg),addr.udpPort,'127.0.0.1',err=>err?reject(err):resolve()));
  const box={type:'live_action_pickup',action:'object_already_looted',subcats:['yellow-loot-boxes'],
    x:-4069.7,y:7404.1,z:27.9,radius:4,model:0xc0323ac3};
  const event=(item_hash,ts)=>({type:'progress_update',source:'collectible_pickup',category:'collectibles',item_hash,ts});
  async function barrier(hash){
    await send(event(hash,Date.now()));
    for(let i=0;i<30;i++){
      const p=await progress();
      if(hashes(p).includes(hash))return p;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail('fresh UDP positive control not delivered');
  }
  const a=await write('a',[discoveries(group(3))]);
  const old=Date.now();
  await send({...box,ts:old});
  assert.ok(hashes(await barrier('abc00001')).includes('yellow-loot-box-221'));
  const b=await write('b',[discoveries(group(3))]);
  await send({...box,ts:old});
  await send(event('abc00002',old));
  await send({...event('abc00003',Date.now()),slotId:a.slotId});
  await send({type:'progress_update',items:[event('abc00004',old),event('abc00005',Date.now())]});
  assert.deepEqual(hashes(await barrier('abc00006')),['abc00005','abc00006']);
  const next=path.join(root,'next');fs.mkdirSync(next);
  const beforeReset=Date.now();
  await new Promise(resolve=>setTimeout(resolve,10));
  await watcher.setDirectory(next);
  await send({...box,ts:beforeReset});
  await barrier('abc00007');
  const c=await write('c',[discoveries(group(3))],next);
  assert.deepEqual(hashes(c),[]);
  const history=JSON.parse(fs.readFileSync(path.join(root,'live-action-progress.json'),'utf8'));
  assert.ok(history[a.slotId]['yellow-loot-box-221']);
  assert.ok(!history[b.slotId]&&!history[c.slotId]);
  await send({...box,ts:Date.now()});
  assert.ok(hashes(await barrier('abc00008')).includes('yellow-loot-box-221'));
});

function buildVodkaManifest(containerName, displayName, blobNames) {
  const parts = [];
  for (const str of [containerName, displayName, ...blobNames]) {
    const strBuf = Buffer.from(str, 'utf8');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(strBuf.length, 0);
    parts.push(lenBuf, strBuf);
  }
  return Buffer.concat(parts);
}

test('only the latest committed story slot contributes progress, including on restart', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'story-slots-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [slot, time, hash] of [['SARC0001', 200, 'c1e908d2'], ['SARC0015', 100, 'aae49679']]) {
    const dir = path.join(root, slot + '~test', 'v1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest'), buildVodkaManifest(slot, 'Story', ['Save Game Data']));
    fs.writeFileSync(path.join(dir, '0'), JSON.stringify({ CodeSaveBlocks: [{ Name: 'dbf71c51',
      Data: { Discoverables: [{ DiscoverableType: 3, NameHashes: [hash], Flags: [1] }] } }] }));
    fs.utimesSync(path.join(dir, 'manifest'), time, time);
    fs.utimesSync(path.join(dir, '0'), time, time);
  }
  const watcher = new VodkaSaveWatcher();
  watcher.saveDirs = [root];
  await watcher.scanNow();
  assert.deepEqual([...watcher.knownHashes], ['c1e908d2']);
  assert.equal(watcher.lastExtendedProgress.inventoryUnavailable, true);
  assert.equal(watcher.getStatus().importStatus, 'partial', 'fixture lacks inventory data');
  const restarted = new VodkaSaveWatcher();
  restarted.saveDirs = [root];
  await restarted.scanNow();
  assert.deepEqual([...restarted.knownHashes], ['c1e908d2']);
  fs.utimesSync(path.join(root, 'SARC0015~test', 'v1', 'manifest'), 300, 300);
  await watcher.scanNow();
  assert.deepEqual([...watcher.knownHashes], ['aae49679']);
  fs.utimesSync(path.join(root, 'SARC0001~test', 'v1', 'manifest'), 400, 400);
  await watcher.scanNow();
  assert.deepEqual([...watcher.knownHashes], ['c1e908d2']);
  fs.utimesSync(path.join(root, 'SARC0015~test', 'v1', 'manifest'), 500, 500);
  const changed = new VodkaSaveWatcher();
  changed.saveDirs = [root];
  await changed.scanNow();
  assert.deepEqual([...changed.knownHashes], ['aae49679']);
});

test('parseVodkaManifest decodes VODKA length-prefixed container manifest', () => {
  const buf = buildVodkaManifest('SARC0015', '(Autosave) Day Release', [
    'Save Game Header',
    'Save Game Data',
  ]);
  const parsed = parseVodkaManifest(buf);
  assert.equal(parsed.containerName, 'SARC0015');
  assert.equal(parsed.displayName, '(Autosave) Day Release');
  assert.deepEqual(parsed.blobs, ['Save Game Header', 'Save Game Data']);
});

test('VodkaSaveWatcher copies save blobs read-only, ignores .new/.gone, and resolves hashes', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vodka-watcher-test-'));
  try {
    const containerDir = path.join(tmpRoot, 'saves', 'user0', 'SARC0015~deadbeef12345678');
    const v2Dir = path.join(containerDir, 'v2');
    const v3NewDir = path.join(containerDir, 'v3.new');
    const v1GoneDir = path.join(containerDir, 'v1.gone');

    fs.mkdirSync(v2Dir, { recursive: true });
    fs.mkdirSync(v3NewDir, { recursive: true });
    fs.mkdirSync(v1GoneDir, { recursive: true });

    const manifestBuf = buildVodkaManifest('SARC0015', 'Autosave', [
      'Save Game Header',
      'Save Game Data',
    ]);
    fs.writeFileSync(path.join(v2Dir, 'manifest'), manifestBuf);
    fs.writeFileSync(path.join(v2Dir, '0'), Buffer.from('header-stub'));

    // Minimal plaintext JSAV matching GTA VI CodeSaveBlocks structure
    const jsav = {
      CodeSaveBlocks: [
        {
          Name: '0xe4fcc5fa',
          Data: {
            bc515b02: {
              '2c99b768': ['0xfde58ff0', '0x2a396897'],
              cab27d5f: [5, 0],
            },
          },
        },
        {
          Name: '0xdee848ca',
          Data: {
            Data: [{ Id: '0x865ff13b', Status: 0x8be }],
          },
        },
        {
          Name: '0x940e954d',
          Data: {
            FlagState: [{ Name: '0x03aa7058', StateFlags: 0x80680 }],
          },
        },
        {
          Name: '0xdbf71c51',
          Data: {
            Discoverables: [
              {
                DiscoverableType: 3,
                NameHashes: ['0xaae49679'],
                Flags: [1],
              },
            ],
          },
        },
      ],
    };
    const jsavStr = JSON.stringify(jsav);
    fs.writeFileSync(path.join(v2Dir, '1'), jsavStr, 'utf8');

    // Staging / deleted dirs that watcher must NEVER touch or read
    fs.writeFileSync(path.join(v3NewDir, 'manifest'), Buffer.from('in-progress'));
    fs.writeFileSync(path.join(v1GoneDir, 'manifest'), Buffer.from('deleted'));

    const catalog = loadDataCatalog();
    const emitted = [];

    const watcher = new VodkaSaveWatcher({
      saveDirs: [tmpRoot],
      catalog,
      onProgress: (items, meta) => {
        emitted.push({ items, meta });
      },
    });

    watcher.saveDirs = [tmpRoot];
    await watcher.scanNow();

    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].meta.source, 'save_parser');

    const byHash = new Map(emitted[0].items.map((i) => [i.hash, i]));
    assert.equal(byHash.get('fde58ff0')?.name, 'streetartaholtrashloc001');
    assert.equal(byHash.get('865ff13b')?.name, 'Ocean Beach Lab');
    assert.equal(byHash.get('03aa7058')?.name, 'ShoreFront - Ocean Beach');
    assert.equal(byHash.get('aae49679')?.name, 'Decker Crake');
    // Unfound collectible (stateFlags = 0) must not be emitted
    assert.equal(byHash.has('2a396897'), false);

    // Verify original VODKA files were never modified or deleted
    assert.equal(fs.existsSync(path.join(v3NewDir, 'manifest')), true);
    assert.equal(fs.existsSync(path.join(v1GoneDir, 'manifest')), true);
    assert.deepEqual(fs.readFileSync(path.join(v2Dir, 'manifest')), manifestBuf);
    assert.equal(fs.readFileSync(path.join(v2Dir, '1'), 'utf8'), jsavStr);

    // Second scan without file changes should emit nothing new
    await watcher.scanNow();
    assert.equal(emitted.length, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('connect waits for an active scan and retries its cached result', async () => {
  const watcher = new VodkaSaveWatcher();
  watcher.saveDirs = [__dirname];
  watcher._discoverSaveTargets = (_, depth, targets) => targets.push({});
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  watcher._processTarget = async () => {
    if (watcher.fileFingerprints.has('slot')) return;
    if (++calls === 1) await gate;
    watcher.fileFingerprints.set('slot', calls);
  };
  const initial = watcher.scanNow();
  const refresh = watcher.refreshSave();
  release();
  await refresh;
  await initial;
  assert.equal(watcher.fileFingerprints.get('slot'), 2);
});


test('incomplete higher story version never selects an older playthrough', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-committed-stories-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const version = (slot, n, time, data = true) => {
    const dir = path.join(root, slot, 'v' + n);
    fs.mkdirSync(dir, {recursive:true});
    const manifest = path.join(dir,'manifest');
    fs.writeFileSync(manifest,buildVodkaManifest(slot,'Story',['Save Game Header','Save Game Data']));
    fs.utimesSync(manifest,time,time);
    fs.writeFileSync(path.join(dir,'0'),'header');
    if (data) fs.writeFileSync(path.join(dir,'1'),'data');
    return dir;
  };
  const last = version('SARC0001',1,200);
  version('SARC0002',1,100);
  const a2=path.join(root,'SARC0001','v2');
  fs.mkdirSync(a2);
  const watcher = new VodkaSaveWatcher({saveDirs:[root]});
  watcher._processTarget = async (t, accept) => { accept(); return t.versionDir; };
  assert.deepEqual(await watcher.scanNow(),[last], 'a directory alone is not a committed version');
  const slot = watcher.slotId;
  version('SARC0001',2,300,false);
  assert.deepEqual(await watcher.scanNow(),[last], 'header blob alone cannot replace data blob');
  fs.writeFileSync(path.join(a2,'1'),'');
  assert.deepEqual(await watcher.scanNow(),[last], 'zero-byte data is incomplete');
  fs.rmSync(last,{recursive:true});
  assert.deepEqual(await watcher.scanNow(),[], 'transient gap keeps last snapshot');
  assert.equal(watcher.slotId,slot);
  fs.writeFileSync(path.join(a2,'1'),'committed');
  assert.deepEqual(await watcher.scanNow(),[a2], 'publishing a blob does not require touching the manifest');
  assert.equal(watcher.slotId,slot);
  version('SARC0001',1,50);
  fs.unlinkSync(path.join(a2,'1'));
  assert.deepEqual(await watcher.scanNow(),[], 'published version regressed; ignore older A and B');
  assert.equal(watcher.slotId,slot);
  version('SARC0002',2,400);
  assert.deepEqual(await watcher.scanNow(),[path.join(root,'SARC0002','v2')], 'a genuinely newer complete slot still wins');
  assert.notEqual(watcher.slotId,slot);
  watcher.resetSlot(null);
  assert.equal(watcher.lastSelectedMtime,-Infinity);
});

test('direct saves coexist with nonstory settings containers', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-direct-story-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const version = path.join(root,'Settings','v1');
  fs.mkdirSync(version,{recursive:true});
  fs.writeFileSync(path.join(version,'manifest'),buildVodkaManifest('Settings','Cfg',['Settings']));
  fs.writeFileSync(path.join(version,'0'),'settings');
  fs.writeFileSync(path.join(version,'ignored.sav'),'not a standalone story');
  const direct = path.join(root,'story.sav');
  fs.writeFileSync(direct,'story');
  fs.utimesSync(direct,100,100);
  const watcher = new VodkaSaveWatcher({saveDirs:[root]});
  watcher._processTarget = async (t, accept) => { accept(); return t.filePath || t.containerDir; };
  assert.deepEqual(await watcher.scanNow(),[direct]);
  const story = path.join(root,'SARC0001','v1');
  fs.mkdirSync(story,{recursive:true});
  fs.writeFileSync(path.join(story,'manifest'),buildVodkaManifest('SARC0001','Story',['Save Game Data']));
  fs.writeFileSync(path.join(story,'0'),'data');
  assert.deepEqual(await watcher.scanNow(),[path.dirname(story)],'committed story container still wins');
});


test('header-only read refreshes metadata without erasing or inheriting slot progress', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-header-only-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const blob=path.join(root,'slot.sav');
  let published=0, events=0;
  const watcher=new VodkaSaveWatcher({saveDirs:[],persistentParser:true,
    onSaveParsed:()=>published++,onProgress:()=>events++});
  let counter=0;
  async function scan(result) {
    fs.writeFileSync(blob,'x'.repeat(++counter)); // Always a distinct fingerprint.
    watcher._parserDaemon.parse=async()=>result;
    return watcher._processTarget({kind:'direct_file',filePath:blob});
  }
  watcher.resetSlot('slot-a');
  await scan({ok:true,header:{label:'old'},items:[{hash:'00000001'}],checklist:{story:3},
    exploredRegions:['coast'],gangDetails:{a:true},extendedProgress:{animals:['00000002']}});
  const headerOnly={ok:true,headerOnly:true,header:{label:'new'},items:[],importStatus:'header_only'};
  await scan(headerOnly);
  assert.equal(watcher.getStatus().importStatus,'header_only');
  assert.deepEqual(watcher.lastSaveHeader,{label:'new'});
  assert.deepEqual([...watcher.knownHashes],['00000001']);
  assert.deepEqual(watcher.lastChecklist,{story:3});
  assert.deepEqual(watcher.lastGangDetails,{a:true});
  assert.deepEqual(watcher.lastExploredRegions,['coast']);
  assert.deepEqual(watcher.lastExtendedProgress,{animals:['00000002']});
  assert.deepEqual([published,events],[1,1]);
  await scan({ok:true,items:[],extendedProgress:{}});
  assert.equal(watcher.importStatus,'ready');
  assert.deepEqual([...watcher.knownHashes],[]);
  assert.equal(watcher.lastChecklist,null);
  assert.deepEqual([published,events],[2,1]);
  await scan({ok:true,items:[{hash:'00000003'}],checklist:{story:9}});
  watcher.resetSlot('slot-b');
  await scan(headerOnly);
  assert.deepEqual([...watcher.knownHashes],[]);
  assert.equal(watcher.lastChecklist,null);
  assert.equal(watcher.lastExtendedProgress,null);
  assert.deepEqual([published,events],[3,2]);
});


test('only a stable, successful read may switch the active slot', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-candidate-race-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const watcher=new VodkaSaveWatcher({saveDirs:[root],persistentParser:true});
  const first=path.join(root,'old.sav'), next=path.join(root,'new.sav');
  fs.writeFileSync(first,'valid');fs.utimesSync(first,100,100);
  watcher._parserDaemon.parse=async()=>({ok:true,items:[{hash:'00000004'}]});
  await watcher.scanNow();
  const old=watcher.slotId;
  assert.ok(old);
  fs.writeFileSync(next,'partial');fs.utimesSync(next,200,200);
  watcher._parserDaemon.parse=async()=>({ok:false,error:'incomplete fixture'});
  await watcher.scanNow();
  assert.equal(watcher.slotId,old);
  assert.deepEqual([...watcher.knownHashes],['00000004']);
  watcher._parserDaemon.parse=async()=>{
    fs.writeFileSync(next,'changed while reading');
    return {ok:true,items:[]};
  };
  await watcher.scanNow();
  assert.equal(watcher.slotId,old);
  assert.deepEqual([...watcher.knownHashes],['00000004']);
  watcher._parserDaemon.parse=async()=>({ok:true,items:[]});
  await watcher.scanNow();
  assert.notEqual(watcher.slotId,old);
  assert.deepEqual([...watcher.knownHashes],[]);
});


test('missing active save directory cannot roll back progress', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-active-slot-gap-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const writeVersion=(name,n,time,data)=>{
    const dir=path.join(root,name,'v'+n);
    fs.mkdirSync(dir,{recursive:true});
    const manifest=path.join(dir,'manifest');
    fs.writeFileSync(manifest,buildVodkaManifest(name,'Story',['Save Game Data']));
    fs.utimesSync(manifest,time,time);
    fs.writeFileSync(path.join(dir,'0'),data);
    return dir;
  };
  const active=writeVersion('SARC0001',2,200,'00000001');
  const old=writeVersion('SARC0002',1,100,'00000002');
  const standalone=path.join(root,'backup.sav');
  fs.writeFileSync(standalone,'00000004');
  fs.utimesSync(standalone,90,90);
  const changes=[];
  const watcher=new VodkaSaveWatcher({saveDirs:[root],persistentParser:true,
    onSlotChanged:()=>changes.push(watcher.slotId)});
  watcher._parserDaemon.parse=async file=>({ok:true,items:[{hash:fs.readFileSync(file,'utf8')}]});
  await watcher.scanNow();
  const activeSlot=watcher.slotId;
  assert.deepEqual([...watcher.knownHashes],['00000001']);

  // First erase only the latest version, leaving a valid older version of the active slot.
  writeVersion('SARC0001',1,150,'00000003');
  fs.rmSync(active,{recursive:true});
  assert.deepEqual(await watcher.scanNow(),[],'an older version cannot replace the last committed version');
  assert.deepEqual([...watcher.knownHashes],['00000001']);

  // Then remove the entire slot and try older, tied, and missing alternate saves.
  fs.rmSync(path.dirname(active),{recursive:true});
  assert.deepEqual(await watcher.scanNow(),[],'an older playthrough cannot replace a missing slot');
  const manifest=path.join(old,'manifest');
  fs.utimesSync(manifest,200,200);
  assert.deepEqual(await watcher.scanNow(),[],'a tie is not evidence of a newly written playthrough');
  fs.rmSync(path.dirname(old),{recursive:true});
  assert.deepEqual(await watcher.scanNow(),[],'an older standalone fallback cannot replace a missing slot');
  fs.unlinkSync(standalone);
  assert.deepEqual(await watcher.scanNow(),[],'a gap with no visible saves cannot clear progress');
  assert.equal(watcher.slotId,activeSlot);
  assert.deepEqual([...watcher.knownHashes],['00000001']);
  assert.deepEqual(changes,[activeSlot]);

  // A genuinely newer save is still accepted; explicit source selection can rewind.
  writeVersion('SARC0002',2,201,'00000002');
  await watcher.scanNow();
  assert.notEqual(watcher.slotId,activeSlot);
  assert.deepEqual([...watcher.knownHashes],['00000002']);
  const restored=writeVersion('SARC0001',1,120,'00000003');
  await watcher.setDirectory(path.dirname(restored));
  assert.equal(watcher.slotId,activeSlot);
  assert.deepEqual([...watcher.knownHashes],['00000003']);
  await watcher.setDirectory(null);
  assert.equal(watcher.slotId,null);
  assert.deepEqual([...watcher.knownHashes],[]);
});


test('new-slot header alone cannot replace a complete snapshot', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-pending-header-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const a=path.join(root,'slot-a.sav'), b=path.join(root,'slot-b.sav');
  const changes=[];
  const snapshots=[];
  const watcher=new VodkaSaveWatcher({saveDirs:[root],persistentParser:true,
    onSlotChanged:()=>changes.push(watcher.slotId),onSaveParsed:()=>snapshots.push(watcher.slotId)});
  const aFull={ok:true,header:{name:'A'},items:[{hash:'00000001'}],checklist:{story:3}};
  const bHeader={ok:true,headerOnly:true,header:{name:'B'},items:[],importStatus:'header_only'};
  let parsed=aFull;
  watcher._parserDaemon.parse=async()=>parsed;
  fs.writeFileSync(a,'complete A');
  fs.utimesSync(a,100,100);
  await watcher.scanNow();
  const slotA=watcher.slotId;

  fs.writeFileSync(b,'header B');
  fs.utimesSync(b,200,200);
  parsed=bHeader;
  await watcher.scanNow();
  assert.equal(watcher.slotId,slotA);
  assert.deepEqual([...watcher.knownHashes],['00000001']);
  assert.deepEqual(watcher.lastChecklist,{story:3});
  assert.deepEqual(watcher.lastSaveHeader,{name:'A'});
  assert.equal(watcher.importStatus,'header_only');
  assert.deepEqual(changes,[slotA]);
  assert.deepEqual(snapshots,[slotA]);

  fs.writeFileSync(b,'complete B with empty progress');
  fs.utimesSync(b,200,200); // The earlier header may share the same timestamp.
  parsed={ok:true,header:{name:'B'},items:[]};
  await watcher.scanNow();
  const slotB=watcher.slotId;
  assert.notEqual(slotA,slotB);
  assert.deepEqual([...watcher.knownHashes],[]);
  assert.deepEqual(watcher.lastSaveHeader,{name:'B'});
  assert.deepEqual(snapshots,[slotA,slotB]);

  // A reset is explicit, so a first header-only read still exposes metadata.
  watcher.resetSlot(null);
  parsed=bHeader;
  await watcher.scanNow();
  assert.equal(watcher.slotId,slotB);
  assert.deepEqual(watcher.lastSaveHeader,{name:'B'});
  assert.deepEqual(snapshots,[slotA,slotB]);
});

test('malformed plaintext save bytes do not replace the active committed snapshot', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-malformed-save-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const a=path.join(root,'slot-a.sav'), b=path.join(root,'slot-b.sav');
  const save = hashes=>JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',
    Data:{Discoverables:[{DiscoverableType:3,NameHashes:hashes,Flags:hashes.map(()=>1)}]}}]});
  const watcher=new VodkaSaveWatcher({saveDirs:[root]});
  fs.writeFileSync(a,save(['aae49679'])); fs.utimesSync(a,100,100);
  await watcher.scanNow(); const slot=watcher.slotId;
  assert.deepEqual([...watcher.knownHashes],['aae49679']);
  for (const [i,raw] of ['{','{}','{"CodeSaveBlocks":null}','{"CodeSaveBlocks":[]}',
    '{"CodeSaveBlocks":[{}]}','{"CodeSaveBlocks":[{"Name":"dbf71c51","Data":null}]}'].entries()) {
    fs.writeFileSync(b,raw); fs.utimesSync(b,200+i,200+i);
    await watcher.scanNow();
    assert.equal(watcher.slotId,slot,raw);
    assert.deepEqual([...watcher.knownHashes],['aae49679'],raw);
    assert.equal(watcher.importStatus,'error',raw);
  }
  fs.writeFileSync(b,save([])); fs.utimesSync(b,300,300);
  await watcher.scanNow();
  assert.notEqual(watcher.slotId,slot,'valid empty save still commits');
  assert.equal(watcher.knownHashes.size,0);
});

test('same data with newly published manifest refreshes slot high-water; changing manifest during parse cannot commit', async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-manifest-revision-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const make=(slot,time,data)=>{
    const dir=path.join(root,slot,'v1'); fs.mkdirSync(dir,{recursive:true});
    const manifest=path.join(dir,'manifest'); fs.writeFileSync(manifest,buildVodkaManifest(slot,'Story',['Save Game Data']));
    fs.utimesSync(manifest,time,time);
    fs.writeFileSync(path.join(dir,'0'),data); return {dir,manifest};
  };
  const a=make('SARC0001',100,'00000001');
  const b=make('SARC0002',50,'00000002');
  const watcher=new VodkaSaveWatcher({saveDirs:[root],persistentParser:true});
  watcher._parserDaemon.parse=async file=>({ok:true,items:[{hash:fs.readFileSync(file,'utf8')}]});
  await watcher.scanNow(); const slot=watcher.slotId;
  assert.equal(watcher.lastSelectedMtime,100000);
  fs.utimesSync(a.manifest,200,200);
  await watcher.scanNow();
  assert.equal(watcher.lastSelectedMtime,200000,'changed manifest is a new committed revision even when data bytes are identical');
  fs.rmSync(path.dirname(a.dir),{recursive:true});
  fs.utimesSync(b.manifest,150,150);
  await watcher.scanNow();
  assert.equal(watcher.slotId,slot,'older slot cannot replace now missing active slot');
  assert.deepEqual([...watcher.knownHashes],['00000001']);
  fs.utimesSync(b.manifest,300,300);
  const parse=watcher._parserDaemon.parse;
  watcher._parserDaemon.parse=async file=>{
    fs.utimesSync(b.manifest,301,301); return parse(file);
  };
  await watcher.scanNow();
  assert.equal(watcher.slotId,slot,'manifest changed mid-parse; do not apply obsolete result');
  watcher._parserDaemon.parse=parse;
  await watcher.scanNow();
  assert.notEqual(watcher.slotId,slot);
  assert.equal(watcher.lastSelectedMtime,301000);
  assert.deepEqual([...watcher.knownHashes],['00000002']);
});
test('Full HTTP progress stays on the committed slot through interrupted plaintext publication',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-http-save-publication-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const source=path.join(root,'saves'); fs.mkdirSync(source);
  const a=path.join(source,'a.sav'), b=path.join(source,'b.sav');
  const save = hashes=>JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',
    Data:{Discoverables:[{DiscoverableType:3,NameHashes:hashes,Flags:hashes.map(()=>1)}]}}]});
  fs.writeFileSync(a,save(['aae49679'])); fs.utimesSync(a,100,100);
  const srv=require('../index').createServer({
    rootDir:root,saveDirs:[source],enableSaveWatcher:false,enableAutoPluginSync:false,
    configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
  });
  const addr=await srv.start();
  try{
    const progress=async()=>{
      const res=await fetch('http://127.0.0.1:'+addr.httpPort+'/api/progress');
      assert.equal(res.status,200); return res.json();
    };
    await srv.saveWatcher.scanNow(); const p=await progress();
    assert.ok(p.slotId);
    assert.ok(p.items.some(i=>i.hash==='aae49679'));
    for (const [i,raw] of ['{"CodeSaveBlocks":','{"invalid":true}'].entries()){
      fs.writeFileSync(b,raw); fs.utimesSync(b,200+i,200+i);
      await srv.saveWatcher.scanNow(); const q=await progress();
      assert.equal(q.slotId,p.slotId);assert.ok(q.items.some(i=>i.hash==='aae49679'));
    }
    fs.writeFileSync(b,save(['c1e908d2'])); fs.utimesSync(b,300,300);
    await srv.saveWatcher.scanNow(); const q=await progress();
    assert.notEqual(q.slotId,p.slotId);
    assert.ok(q.items.some(i=>i.hash==='c1e908d2'));
    assert.ok(!q.items.some(i=>i.hash==='aae49679'));
  }finally{await srv.stop()}
});


test('Indexed activity rows preserve partial same-slot authority and require exact composite drone identity',async t=>{
  const {write}=await saveFixture(t);
  const data=require('../reviewed_completion_links.json').rows;
  const base=data.find(r=>r.kind==='stunt'&&r.status==='verified');
  const med=data.find(r=>r.kind==='meditation'&&r.hashes.length===2);
  const race=data.find(r=>r.kind==='raceTrial');
  const drone=data.find(r=>r.kind==='drone');
  const other=data.find(r=>r.kind==='drone'&&r.ownerHash!==drone.ownerHash&&r.hashes[0]===drone.hashes[0]);
  assert.ok(other);
  const p={base:base.hashes[0],med:med.hashes,race:race.hashes[0],drone:drone.hashes[0],owner:drone.ownerHash,other:other.ownerHash};
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl,garage,compendium as cp,collectibles2 as coll
p=json.loads(sys.argv[3]); h=lambda x:int(x,16)
b=lambda v:('int32','completionstate',h(p['base']),'story000',v)
m=lambda i,v:('bool','meditatedatspot',h(p['med'][i]),'story000',v)
r=lambda v:('u8','highestmedal',h(p['race']),'story000',v)
d=lambda owner,v:('int32','completionstate',h(p['drone']),h(owner),v)
def fixture(rows):
 return synth.container([(fl.STATS,synth.stats_section(rows))]+[(k,synth.code_section(k,{})) for k in (garage.SEC_INV,cp.SEC,coll.SEC)])
samples=[
 [b(1),m(0,True),m(1,True),r(2),d(p['owner'],3),d(p['other'],0)],
 [b(2),m(0,True),r(1),d(p['other'],3)],
 [b(0),m(1,False),r(3),d(p['owner'],0)],
 [b(1),b(0),m(0,False),m(0,True),r(4),d(p['other'],0),d(p['other'],3)],
 [b(3),m(0,True),r(4),d(p['other'],3)],
]
print(json.dumps([base64.b64encode(fixture(x)).decode() for x in samples]))
`;
  const files=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify(p)],{encoding:'utf8'})).map(s=>Buffer.from(s,'base64'));
  const has=(p,r)=>p.reviewedCompletion.found.includes(r.id);
  let a=await write('one',files[0]);
  for(const row of [base,med,race,drone])assert.equal(has(a,row),true,row.id);
  assert.equal(has(a,other),false);
  a=await write('one',files[1]);
  assert.equal(has(a,base),true,'unknown challenge-only state does not erase last confirmed result');
  assert.equal(has(a,med),true,'absent variant retains same-slot confirmed row');
  assert.equal(has(a,race),false,'bronze not previously achieved after explicit medal=1');
  assert.equal(has(a,drone),true);assert.equal(has(a,other),true);
  a=await write('one',files[2]);
  assert.equal(has(a,base),false);assert.equal(has(a,med),false);assert.equal(has(a,race),true);assert.equal(has(a,drone),false);assert.equal(has(a,other),true);
  a=await write('one',files[3]);
  assert.equal(has(a,base),false,'duplicate state cannot award');assert.equal(has(a,med),false);assert.equal(has(a,other),true,'duplicate conflicting row does not revoke prior evidence');
  a=await write('two',files[4]);
  assert.equal(has(a,base),true);assert.equal(has(a,med),false,'different slot cannot supply missing second variant');
  assert.equal(has(a,drone),false);assert.equal(has(a,other),true);
});


test('Shooting range medals require all exact tiers of one owner in one indexed save', async t=>{
  const {write,srv,progress}=await saveFixture(t);
  const rows=require('../reviewed_completion_links.json').rows.filter(r=>r.kind==='shootingRange');
  assert.equal(rows.length,12);
  const a=rows.find(r=>r.hashes.length===4), b=rows.find(r=>r.hashes.length===3);
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl,garage,compendium as cp,collectibles2 as coll
rows=json.loads(sys.argv[3]);a=next(r for r in rows if len(r['hashes'])==4);b=next(r for r in rows if len(r['hashes'])==3)
h=lambda x:int(x,16)
def f(r,i,v=2,kind='u8',base='highestmedal',owner=None): return (kind,base,h(r['hashes'][i]),h(owner or r['ownerHash']),v)
def allrows(r,v=2): return [f(r,i,v) for i in range(len(r['hashes']))]
import completiondata as cd
def fixture(fields): return synth.container([(fl.STATS,synth.stats_section(fields+[('int32','completionstate',cd.BASE_JUMPS[0],'story000',0)]))]+[(k,synth.code_section(k,{})) for k in (garage.SEC_INV,cp.SEC,coll.SEC)])
allpos=[z for r in rows for z in allrows(r)]
partial=allrows(a)[:-1]+[f(a,3,2,owner=b['ownerHash'])]
explicit=allrows(a)[:-1]+[f(a,3,1)]+allrows(b,3)
duplicate=allrows(a)+[f(a,0,2)]
wrongtype=allrows(a)[:-1]+[f(a,3,4,kind='int32')]
wrongbase=allrows(a)[:-1]+[f(a,3,4,base='completionstate')]
wrongvalue=allrows(a)[:-1]+[f(a,3,5)]
print(json.dumps([base64.b64encode(fixture(x)).decode() for x in [allpos,partial,explicit,duplicate,wrongtype,wrongbase,wrongvalue,allrows(a,4)]]))
`;
  const files=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify(rows)],{encoding:'utf8'})).map(s=>Buffer.from(s,'base64'));
  const found=p=>new Set(p.reviewedCompletion.found.filter(id=>rows.some(r=>r.id===id)));
  const run=async(slot,i)=>found(await write(slot,files[i]));
  let done=await run('first',0);assert.deepEqual(done,new Set(rows.map(r=>r.id)));
  done=await run('first',1);assert.equal(done.has(a.id),true,'partial same-slot evidence preserves last complete result');
  done=await run('first',2);assert.equal(done.has(a.id),false);assert.equal(done.has(b.id),true);
  for(const i of [3,4,5,6]){done=await run('first',i);assert.equal(done.has(a.id),false,'unknown cannot resurrect explicitly incomplete range');}
  done=await run('second',1);assert.equal(done.size,0,'different save cannot supply missing required tier');
  // Even exact physical pin ID or namespaced proof is not an authoritative live observation.
  for(const hash of [a.id,'range:'+a.id,...a.hashes])srv.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category:'shootingRanges',item_hash:hash,source:'runtime_hook',native_id:'0x37FD10C1898043D5',collected:true})),{address:'127.0.0.1'});
  assert.equal(found(await progress()).size,0);
  done=await run('second',7);assert.deepEqual(done,new Set([a.id]));
});


test('All 42 drone route identities including corrected Draper course order use exact owner+route flags', async t=>{
  const {write}=await saveFixture(t);
  const rows=require('../reviewed_completion_links.json').rows.filter(r=>r.kind==='drone'&&r.status==='verified');
  assert.equal(rows.length,42);
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl,garage,compendium as cp,collectibles2 as coll
rows=json.loads(sys.argv[3]);h=lambda x:int(x,16)
def f(r,v):return ('u8','completionstate',h(r['hashes'][0]),h(r['ownerHash']),v)
def fixture(fields):return synth.container([(fl.STATS,synth.stats_section(fields))]+[(k,synth.code_section(k,{})) for k in (garage.SEC_INV,cp.SEC,coll.SEC)])
draper=next(r for r in rows if r['id']=='drone-race-008')['ownerHash']; dr=[r for r in rows if r['ownerHash']==draper]
print(json.dumps([base64.b64encode(fixture(x)).decode() for x in [[f(r,3) for r in rows], [f(r,int(r['id']=='drone-race-008')) for r in dr], [f(r,int(r['id']=='drone-race-007')) for r in dr], [f(r,int(r['id']=='drone-race-009')) for r in dr]]]))
`;
  const files=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify(rows)],{encoding:'utf8'})).map(s=>Buffer.from(s,'base64'));
  const found=p=>new Set(p.reviewedCompletion.found.filter(id=>/^drone-race-/.test(id)));
  assert.deepEqual(found(await write('all',files[0])),new Set(rows.map(r=>r.id)));
  for(const [i,id] of [[1,'drone-race-008'],[2,'drone-race-007'],[3,'drone-race-009']])
    assert.deepEqual(found(await write('draper-'+i,files[i])),new Set([id]));
});


test('One-off encounter outcome evidence is shared across exact alternate starts, never unrelated pins or slots', async t=>{
  const {write,addr,watcher,srv}=await saveFixture(t);
  const group=require('../reviewed_encounter_groups.json').groups.find(g=>g.id==='no-paws-clause');
  assert.equal(group.pins.length,4);
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl,completiondata as cd
from test_missables import tags_section
from test_nopaws import flow_section
TAG, ARM, OVER, RESCUE, KILLED, FAILED=0x0308b043,0x289f15b1,0x7393ef18,0xd263d73e,0xed699cde,0x5b2a230b
anchor=(fl.STATS,synth.stats_section([('int32','completionstate',cd.BASE_JUMPS[0],'story000',0)]))
def sample(tags,done,with_anchor=True):
 sec=[]
 if with_anchor:sec.append(anchor)
 if tags is not None:sec.append((0x8496351d,tags_section(tags)))
 if done is not None:sec.append((0xd9851844,flow_section(done=done)))
 return synth.container(sec)
print(json.dumps([base64.b64encode(x).decode() for x in [sample([TAG],[OVER,RESCUE],False),sample([TAG],None),sample([ARM],[OVER,KILLED]),sample([TAG],[OVER,RESCUE,KILLED]),sample([ARM],[]),sample([TAG],[OVER,RESCUE]),sample([ARM],[OVER,FAILED])]]))
`;
  const samples=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'})).map(s=>Buffer.from(s,'base64'));
  const pins=async()=> (await (await fetch('http://127.0.0.1:'+addr.httpPort+'/api/overlay/pins?full=1')).json()).pins;
  const check=async status=>{
    const rows=await pins();
    for(const p of group.pins){const pin=rows.find(x=>x.id===p.id);assert.equal(pin.encounterGroupId,group.id);assert.equal(pin.encounterStatus,status,p.id);assert.equal(pin.f,status===2?1:0);}
    for(const id of ['random-event-337','random-event-1119']){const pin=rows.find(x=>x.id===id);assert.equal(pin.encounterStatus,0);assert.equal(pin.encounterGroupId,undefined);}
  };
  await write('one',samples[0]);assert.equal(watcher.lastExtendedProgress.encounterGroupStates[group.id],2);await check(2);
  await write('one',samples[1]);await check(2); // incomplete tags-only preserves known state, no new proof
  await write('one',samples[2]);await check(1); // explicit terminal failure is not completion
  await write('one',samples[3]);await check(1); // contradictory success/failure never overwrites known state
  await write('one',samples[0]);await check(2);
  const activeSlot=watcher.slotId;
  const plain=await write('one',[collectibles({UniqueCollectibles:table(),InfiniteCollectibles:table()})]);
  assert.equal(watcher.slotId,activeSlot,'format change is in the same slot');
  assert.equal(watcher.tableSnapshot.format,'plain');
  assert.equal(watcher.lastExtendedProgress.encounterGroupStates,undefined);
  assert.deepEqual(plain.encounterGroupStates,{},'server cannot revive group proof discarded by the watcher');
  await check(0);
  const partial=await write('one',samples[1]);
  assert.equal(watcher.slotId,activeSlot);
  assert.equal(watcher.tableSnapshot.format,'indexed');
  assert.deepEqual(partial.encounterGroupStates,{},'switching back to partial indexed export cannot restore stale completion');
  await check(0);
  await write('one',samples[0]);await check(2);
  await write('two',samples[4]);await check(0); // no evidence in a different valid slot
  // A raw family/proximity or invented group UDP message is not save authority.
  for(const payload of [{type:'progress_update',category:'encounters',source:'random_event',id:group.pins[0].id},{type:'encounter_group_status',groupId:group.id,status:2}])
    srv.udpSocket.emit('message',Buffer.from(JSON.stringify(payload)),{address:'127.0.0.1'});
  await check(0);
  await write('two',samples[5]);await check(2);
  await write('two',samples[6]);await check(1);
});


test('Full rejects duplicate authoritative indexed sections in either order and holds the last verified slot',async t=>{
  const {write,watcher}=await saveFixture(t);
  const range=require('../reviewed_completion_links.json').rows.find(r=>r.kind==='shootingRange');
  const drone=require('../reviewed_completion_links.json').rows.find(r=>r.kind==='drone');
  const script=String.raw`
import sys,json,base64,struct
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl
from test_collectibles2_kenton import tables,K
r,d=json.loads(sys.argv[3]); h=lambda x:int(x,16)
def stats(medal,route):
 return (fl.STATS,synth.stats_section([('u8','highestmedal',h(t),h(r['ownerHash']),medal) for t in r['hashes']] + [('u8','completionstate',h(d['hashes'][0]),h(d['ownerHash']),route)]))
def coll(done):
 data=tables({K.SCAN146[0]:(1,5)} if done else {})
 # Isolate duplicated whole sections from the documented game duplicate
 # item key in the vendor fixture's InfiniteCollectibles table.
 keys=data[K.K_I][K.K_KEYS]['$data']
 assert keys.count(K.INF303[268])==2 and 0xeeeeface not in keys
 keys[len(keys)-1-keys[::-1].index(K.INF303[268])]=0xeeeeface
 return (K.SEC,synth.code_section(K.SEC,data))
a,b=stats(2,1),stats(0,0)
x,y=coll(True),coll(False)
# Valid first/last controls, duplicates in both orders, and repeated unknown
# sections that have no reader. All are synthetic, never game saves.
parts=[[a,x],[b,y],[a,b,y],[b,a,y],[b,x,y],[b,y,x],[a,x,(0x12345678,b'{}'),(0x12345678,b'{}')]]
files=[synth.container(p) for p in parts]
# Valid-looking JSON bytes at a section location overlapping the table or
# an earlier extent must never be readable.
for offset,value in [(16+12,16),(36+12,16+20*len(parts[0])),(16+16,0xffffffff)]:
 data=bytearray(files[0]);struct.pack_into('<I',data,offset,value);files.append(bytes(data))
print(json.dumps({'files':[base64.b64encode(x).decode() for x in files],'coll':format(K.SCAN146[0],'08x')}))
`;
  const built=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify([range,drone])],{encoding:'utf8'}));
  const files=built.files.map(s=>Buffer.from(s,'base64'));
  const check=(p,positive)=>{
    assert.equal(p.reviewedCompletion.found.includes(range.id),positive);
    assert.equal(p.reviewedCompletion.found.includes(drone.id),positive);
    assert.equal(p.items.some(i=>i.hash===built.coll),positive);
  };
  check(await write('one',files[0]),true);
  const firstSlot=watcher.slotId;
  for(const i of [2,3,4,5,7,8,9]){
    const p=await write('one',files[i]);
    assert.equal(watcher.slotId,firstSlot);assert.equal(watcher.importStatus,'error');check(p,true);
  }
  check(await write('one',files[1]),false);
  for(const i of [2,3,4,5,7,8,9]){
    const p=await write('new-'+i,files[i]);
    assert.equal(watcher.slotId,firstSlot);assert.equal(watcher.importStatus,'error');check(p,false);
  }
  check(await write('valid-new',files[6]),true);
  assert.notEqual(watcher.slotId,firstSlot);
});


test('Both documented duplicate meteorite rows remain ambiguous without blocking independent indexed collectibles',async t=>{
  const {write,watcher}=await saveFixture(t);
  const script=String.raw`
import sys,json,base64,copy
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl
from test_collectibles2_kenton import tables,K
DUP=K.INF303[268]
assert DUP==0xbb37d528
item=K.SCAN146[0]
def fixture(first,second,malformed=None):
 data=tables({item:(1,5)},{})
 keys=data[K.K_I][K.K_KEYS]['$data'];flags=data[K.K_I][K.K_FLAGS]['$data'];ps=[i for i,k in enumerate(keys) if k==DUP]
 assert len(ps)==2
 flags[ps[0]]=first;flags[ps[1]]=second
 uk=data[K.K_U][K.K_KEYS]['$data']
 if malformed=='unknown-double':
  keys[ps[0]]=keys[ps[1]]=keys[0]
 elif malformed=='wrong-table':
  uk[-2:]=[DUP,DUP]
 elif malformed=='cross-table':
  uk[-1]=DUP
 elif malformed=='triple': keys[0]=DUP
 return synth.container([(K.SEC,synth.code_section(K.SEC,data))])
files=[fixture(a,b) for a,b in [(0,0),(5,0),(0,5),(5,5)]]+[fixture(5,5,k) for k in ['unknown-double','wrong-table','cross-table','triple']]
print(json.dumps({'files':[base64.b64encode(x).decode() for x in files],'item':format(item,'08x')}))
`;
  const built=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'}));
  const files=built.files.map(s=>Buffer.from(s,'base64'));
  const check=p=>{assert.equal(p.items.some(i=>i.hash===built.item),true);assert.equal(p.items.some(i=>i.hash==='bb37d528'),false);};
  for(const file of files.slice(0,4)){check(await write('one',file));assert.notEqual(watcher.importStatus,'error');}
  const slot=watcher.slotId;
  for(const file of files.slice(4)){check(await write('one',file));assert.equal(watcher.slotId,slot);assert.equal(watcher.importStatus,'error');}
  for(const [i,file] of files.slice(4).entries()){check(await write('bad-'+i,file));assert.equal(watcher.slotId,slot);assert.equal(watcher.importStatus,'error');}
});


test('Reviewed collectible families require the exact declared save table and terminal state',async t=>{
  const {write,srv,progress}=await saveFixture(t);
  const rows=require('../reviewed_completion_links.json').rows;
  const pick=cat=>rows.find(r=>r.category===cat&&r.status==='verified'&&(cat!=='kenton'||r.identityEvidence==='kenton-game-observed-family'));
  const kenton=pick('kenton'),flamingo=pick('flamingos'),meteorite=pick('meteorites');
  const chosen=[kenton,flamingo,meteorite];const hashes=chosen.map(r=>r.hashes[0]);
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth
from test_collectibles2_kenton import tables,K
kh,fh,mh=[int(h,16) for h in json.loads(sys.argv[3])];
def data(u,i):return tables(u,i)
def blob(d):return synth.container([(K.SEC,synth.code_section(K.SEC,d))])
def wrong_table():
 d=data({},{});uk=d[K.K_U][K.K_KEYS]['$data'];ik=d[K.K_I][K.K_KEYS]['$data'];uf=d[K.K_U][K.K_FLAGS]['$data'];inf=d[K.K_I][K.K_FLAGS]['$data'];cnt=d[K.K_I][K.K_COUNT]['$data'];
 for h,idx in [(kh,0),(fh,1)]:
  j=uk.index(h);uk[j],ik[idx]=ik[idx],uk[j];inf[idx]=5;cnt[idx]=2
 j=ik.index(mh);i=2;uk[i],ik[j]=ik[j],uk[i];uf[i]=5
 return d
samples=[data({kh:(1,7),fh:(1,5)},{mh:(1,5,1,0)}),data({kh:(1,1),fh:(1,7)},{mh:(1,5,0,0)}),data({kh:(1,5),fh:(1,5)},{mh:(1,7,1,0)}),wrong_table()]
print(json.dumps([base64.b64encode(blob(x)).decode() for x in samples]))
`;
  const files=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify(hashes)],{encoding:'utf8'})).map(s=>Buffer.from(s,'base64'));
  const flags=p=>chosen.map(r=>p.reviewedCompletion.found.includes(r.id));
  assert.deepEqual(flags(await write('one',files[0])),[true,true,true]);
  assert.deepEqual(flags(await write('one',files[1])),[false,false,false]);
  assert.deepEqual(flags(await write('one',files[2])),[true,true,false]);
  assert.deepEqual(flags(await write('two',files[3])),[false,false,false]);
  const plain=(unique,infinite)=>[{Name:'e4fcc5fa',Data:{UniqueCollectibles:unique,InfiniteCollectibles:infinite}}];
  assert.deepEqual(flags(await write('plain',plain({keys:[hashes[0],hashes[1]],foundCounts:[1,1]}, {keys:[hashes[2]],foundCounts:[1]}))),[false,false,false]);
  assert.deepEqual(flags(await write('plain',plain({keys:[hashes[0],hashes[1]],stateFlags:[7,5]}, {keys:[hashes[2]],stateFlags:[5],foundCounts:[1]}))),[true,true,true]);
  for(const entry of [kenton,flamingo,meteorite]){
    const candidates=rows.filter(r=>r.category===entry.category&&r.status==='candidate');
    const p=await progress();for(const candidate of candidates)assert.equal(p.reviewedCompletion.found.includes(candidate.id),false);
  }
});

test('Exactly two playlists are proved from complete sets of Unique keys in one indexed save',async t=>{
  const {write,srv,progress}=await saveFixture(t);
  const groups={sniper:['6b0a8203','7d35264c','6b7782d1','e04d6c7b'],vault:['03b2ce68','0e91e426','9d1f8143']};
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth
from test_collectibles2_kenton import tables,K
s,v=[[int(k,16) for k in g] for g in json.loads(sys.argv[3])];
def fixture(positive,missing=(),returned=()):
 d=tables();uk=d[K.K_U][K.K_KEYS]['$data'];uf=d[K.K_U][K.K_FLAGS]['$data'];ut=d[K.K_U][K.K_TIME]['$data'];
 filler=[i for i,k in enumerate(uk) if 0x10000000<=k<0x10001000]
 for k in s+v:
  if k in missing:continue
  if k not in uk:uk[filler.pop()]=k
  j=uk.index(k);uf[j]=5 if k in positive else 7 if k in returned else 0;ut[j]=1 if uf[j] else 0
 return synth.container([(K.SEC,synth.code_section(K.SEC,d))])
fixtures=[fixture([s[0],v[0]]),fixture(s+[v[0]]),fixture(s+v),fixture(s+v,missing=[s[0]]),fixture(v),fixture(v,returned=s),fixture(s[:2]),fixture(s[2:])]
print(json.dumps([base64.b64encode(b).decode() for b in fixtures]))
`;
  const files=JSON.parse(require('node:child_process').execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify([groups.sniper,groups.vault])],{encoding:'utf8'})).map(s=>Buffer.from(s,'base64'));
  const state=p=>p.extendedProgress?.playlistCompletion||{};
  assert.deepEqual(state(await write('one',files[0])),{sniper:0,vault:0});
  assert.deepEqual(state(await write('one',files[1])),{sniper:1,vault:0});
  assert.deepEqual(state(await write('one',files[2])),{sniper:1,vault:1});
  assert.deepEqual(state(await write('one',files[3])),{sniper:1,vault:1},'partial same-slot group retains only prior authoritative verdict');
  assert.deepEqual(state(await write('two',files[3])),{vault:1},'missing group cannot cross slot');
  assert.deepEqual(state(await write('two',files[4])),{sniper:0,vault:1},'explicit valid incomplete group revokes its own previous proof');
  assert.deepEqual(state(await write('three',files[5])),{vault:1},'returned-only values are not accepted as playlist poster proof');
  assert.deepEqual(state(await write('three',files[6])),{sniper:0,vault:0});
  assert.deepEqual(state(await write('three',files[7])),{sniper:0,vault:0},'do not union loose flags across saves');
  for(const hash of groups.sniper.concat(groups.vault))srv.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category:'collectibles',item_hash:hash,source:'runtime_hook',native_id:'0xB2C37E9607C2C225',collected:true})),{address:'127.0.0.1'});
  assert.deepEqual(state(await progress()),{sniper:0,vault:0},'slotless live pin proof is not a same-save playlist proof');
});


test('Fresh exact activity flags revoke a pre-copy live result while unavailable rows and unchanged re-read cannot',async t=>{
  const {srv,addr,write,watcher,progress}=await saveFixture(t);
  const rows=require('../reviewed_completion_links.json').rows;
  const stunt=rows.find(r=>r.kind==='stunt'&&r.category==='stunt-jumps'&&r.status==='verified');
  const race=rows.find(r=>r.kind==='raceTrial'&&r.status==='verified');
  const med=rows.find(r=>r.kind==='meditation'&&r.status==='verified'&&r.hashes.length===1);
  assert.ok(stunt&&race&&med);
  const targets=[stunt,race,med];
  const script=String.raw`
import sys,json,base64
sys.path[:0]=[sys.argv[1],sys.argv[2]]
import synth,featurelib as fl
h=[int(x,16) for x in json.loads(sys.argv[3])]
def pack(value):
 rows=[('float','totalprogressmade','story','story000',1.0)]
 if value is not None:
  rows += [('u8','completionstate',h[0],'story000',value), ('u8','highestmedal',h[1],'story000',2 if value else 0), ('bool','meditatedatspot',h[2],'story000',bool(value))]
 return base64.b64encode(synth.container([(fl.STATS,synth.stats_section(rows))])).decode()
print(json.dumps([pack(None),pack(0),pack(1)]))
`;
  const [missing,zero,positive]=JSON.parse(require('node:child_process').execFileSync('python',
    ['-B','-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify(targets.map(r=>r.hashes[0]))],
    {encoding:'utf8'})).map(b=>Buffer.from(b,'base64'));
  const sock=require('node:dgram').createSocket('udp4');
  t.after(()=>sock.close());
  let seq=0,now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const send=async(r,ts=now)=>{
    const event={type:'progress_update',category:r.kind==='stunt'?'stunts':r.kind==='raceTrial'?'raceTrials':'meditations',
      item_hash:r.hashes[0],source:'runtime_hook',native_id:r.kind==='meditation'?'0x518C0B70EE4A192D':'0x37FD10C1898043D5',
      collected:true,completion_state:1,ts,sender_id:'1234567890abcdef0123456789abcdef',sender_seq:++seq};
    const got=require('node:events').once(srv.udpSocket,'message');
    sock.send(JSON.stringify(event),addr.udpPort,'127.0.0.1');await got;
  };
  const api='http://127.0.0.1:'+addr.httpPort;
  const check=async (expected,mapExpected=expected)=>{
    const p=await progress();
    const overlay=(await (await fetch(api+'/api/overlay/pins?full=1')).json()).pins;
    for(const r of targets){
      assert.equal(p.reviewedCompletion.found.includes(r.id),expected.includes(r.id),'snapshot '+r.id);
      assert.equal(overlay.find(q=>q.id===r.id).f,mapExpected.includes(r.id)?1:0,'native '+r.id);
    }
  };
  const manual=async (r,found)=>{
    const {profile,slot,gameSync,scopeVersion}=await (await fetch(api+'/api/overlay/pins?full=1')).json();
    const res=await fetch(api+'/api/overlay/pin-toggle',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:api},
      body:JSON.stringify({profile,slot,gameSync,scopeVersion,id:r.id,found})});
    assert.equal(res.status,200);
  };
  const all=targets.map(r=>r.id);
  await write('a',missing);
  now+=200;for(const r of targets)await send(r);
  const old=now;
  await check(all);
  now+=200;await write('a',missing);await check(all);
  now+=200;await write('a',zero);await check([]);
  for(const r of targets)await send(r,old);await check([]);
  for(const r of targets)await send(r,now);await check([]); // equal-ms is ambiguous
  now+=200;for(const r of targets)await send(r);await check(all);
  await watcher.refreshSave();await check(all);
  now+=200;
  const parse=watcher._parserDaemon.parse.bind(watcher._parserDaemon);
  watcher._parserDaemon.parse=async(...args)=>{now+=200;await send(stunt);return parse(...args);};
  await write('a',zero);await check([stunt.id]);
  watcher._parserDaemon.parse=parse;
  now+=200;await write('a',positive);await check(all);
  await manual(stunt,false);await check(all,all.filter(id=>id!==stunt.id));
  await manual(race,true);
  now+=200;await write('a',zero);await check([],[race.id]);
});

test('Stopping an in-flight save scan must discard parsed progress and suppress fallback after shutdown',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-save-stop-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'slot.sav');
  fs.writeFileSync(file,JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',Data:{Discoverables:[{DiscoverableType:3,NameHashes:['aae49679'],Flags:[1]}]}}]}));
  const published=[];
  const watcher=new VodkaSaveWatcher({saveDirs:[root],persistentParser:true,onProgress:items=>published.push(...items)});
  let release,entered;
  const started=new Promise(resolve=>entered=resolve);
  watcher._parserDaemon.parse=async()=>{entered();return new Promise(resolve=>release=resolve);};
  const scan=watcher.scanNow();
  await started;
  watcher.stop();
  release(null);
  await scan;
  assert.equal(published.length,0,'shutdown must not publish the old parse via fallback');
  assert.equal(watcher.slotId,null);
  assert.deepEqual(await watcher.scanNow(),[],'stopped watcher must not launch another parser');
});

test('A delayed old parser-process exit may not cancel the replacement parser request',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-parser-restart-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'slot.sav');
  fs.writeFileSync(file,JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',Data:{Discoverables:[{DiscoverableType:3,NameHashes:['aae49679'],Flags:[1]}]}}]}));
  const watcher=new VodkaSaveWatcher({saveDirs:[root],persistentParser:true});
  t.after(()=>watcher.stop());
  const bridge=watcher._parserDaemon;
  const old=bridge._ensureProcess();
  assert.ok(old);
  bridge.stopProcOnly();
  const next=bridge.parse(file,null);
  assert.notEqual(bridge.proc,old);
  old.emit('exit',null,'SIGTERM'); // deterministic delayed old-generation exit
  const parsed=await next;
  assert.ok(parsed?.ok,'replacement process must finish its own request');
  assert.equal(parsed.items[0].hash,'aae49679');
});

test('Restart during a pending scan creates a new generation and publishes only the new save',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-save-restart-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'slot.sav');
  const save=h=>JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',Data:{Discoverables:[{DiscoverableType:3,NameHashes:[h],Flags:[1]}]}}]});
  fs.writeFileSync(file,save('aae49679'));
  let incoming;
  const published=[];
  const committed=new Promise(resolve=>incoming=resolve);
  const watcher=new VodkaSaveWatcher({saveDirs:[root],pollIntervalMs:60000,persistentParser:true,
    onProgress:items=>published.push(...items),onSaveParsed:incoming});
  t.after(()=>watcher.stop());
  let release,entered;
  const started=new Promise(resolve=>entered=resolve);
  watcher._parserDaemon.parse=async()=>{entered();return new Promise(resolve=>release=resolve);};
  const scan=watcher.scanNow();
  await started;
  watcher.stop();
  fs.writeFileSync(file,save('bbf49679'));
  watcher.start();
  release({ok:true,items:[{hash:'aae49679',category:'collectible'}]});
  await scan;
  await committed;
  assert.deepEqual(published.map(row=>row.hash),['bbf49679']);
  assert.deepEqual([...watcher.knownHashes],['bbf49679']);
});

test('Parser pipe failure is handled without crashing and the next request can recover',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-parser-pipe-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'slot.sav');
  fs.writeFileSync(file,JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',Data:{Discoverables:[{DiscoverableType:3,NameHashes:['aae49679'],Flags:[1]}]}}]}));
  const watcher=new VodkaSaveWatcher({saveDirs:[root],persistentParser:true});
  t.after(()=>watcher.stop());
  const bridge=watcher._parserDaemon;
  const interrupted=bridge.parse(file,null);
  const old=bridge.proc;
  assert.ok(old);
  const err=Object.assign(new Error('synthetic EPIPE'),{code:'EPIPE'});
  assert.doesNotThrow(()=>old.stdin.emit('error',err),'broken parser pipe must not become an unhandled EventEmitter error');
  assert.equal(await interrupted,null);
  const replacement=bridge.parse(file,null);
  assert.notEqual(bridge.proc,old);
  assert.doesNotThrow(()=>old.stdin.emit('error',err));
  const parsed=await replacement;
  assert.ok(parsed?.ok,'stale pipe error must not cancel replacement');
  assert.equal(parsed.items[0].hash,'aae49679');
});


test('story manifests require one Save Game Data entry and cold ties never choose a playthrough by directory order',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-manifest-ambiguity-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const a=path.join(root,'a'), b=path.join(root,'b');
  const data=hash=>JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',Data:{Discoverables:[{DiscoverableType:3,NameHashes:[hash],Flags:[1]}]}}]});
  const write=(where,slot,n,time,names,bodies)=>{
    const dir=path.join(where,slot,'v'+n);fs.mkdirSync(dir,{recursive:true});
    const man=path.join(dir,'manifest'); fs.writeFileSync(man,buildVodkaManifest(slot,'Story',names));fs.utimesSync(man,time,time);
    bodies.forEach((value,i)=>fs.writeFileSync(path.join(dir,String(i)),value));return man;
  };
  const old=data('aae49679'), other=data('c1e908d2'), name='Save Game Data';
  const scan=async dirs=>{const w=new VodkaSaveWatcher({saveDirs:dirs});t.after(()=>w.stop());await w.scanNow();return w;};
  write(a,'SARC0001',1,100,[name],[old]);
  assert.deepEqual([...(await scan([a])).knownHashes],['aae49679']);
  write(a,'SARC0001',2,200,['Save Game Header'],['header']);
  let w=await scan([a]);assert.equal(w.lastSelectedVersion,1);assert.deepEqual([...w.knownHashes],['aae49679']);
  write(a,'SARC0001',2,200,[name,name],[other,old]);
  w=await scan([a]);assert.equal(w.lastSelectedVersion,1);assert.deepEqual([...w.knownHashes],['aae49679']);
  const ma=write(a,'SARC0001',2,200,[name],[other]);
  w=await scan([a]);assert.equal(w.lastSelectedVersion,2);assert.deepEqual([...w.knownHashes],['c1e908d2']);
  const mb=write(b,'SARC0002',1,200,[name],[old]);
  for(const roots of [[a,b],[b,a]]){const tied=await scan(roots);assert.equal(tied.slotId,null);assert.deepEqual([...tied.knownHashes],[]);}
  w.saveDirs=[a,b];await w.scanNow();assert.deepEqual([...w.knownHashes],['c1e908d2']);
  fs.utimesSync(mb,300,300);await w.scanNow();assert.deepEqual([...w.knownHashes],['aae49679']);
  assert.equal(fs.existsSync(ma),true);
});
