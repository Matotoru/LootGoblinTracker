"use strict";
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const test=require('node:test');
const server=path.resolve(__dirname,'..');
const py=[
 'import sys,json',
 'sys.path.insert(0,sys.argv[1])',
 'from race_pool_evidence import reviewed_race_pool_flags as read',
 'print(json.dumps(read(sys.stdin.buffer.read())))',
].join('\n');
const C=0xba7a26ca, a='17840055136248928344', b='17840055136248928345';
const pool='0xbfaffcf7';
const finish='5bf7f75e',third='afe8c284',second='7437b693',first='6d65fff1',dnf='d56f86b2';
const all=[finish,third,second,first];
function pair(id,k){return '{"$0x7ba4461c":'+id+',"$0x98bab591":{"$data":"0x'+k+'"}}';}
function row(p,...pairs){return '{"$key":"'+p+'","$0xee18971a":['+pairs.join(',')+']}';}
function doc(...rows){return '{"$0x24d043f2":{"$0xba7a26ca":{"$0x86ed7191":['+rows.join(',')+']}}}';}
function jsav(...docs){
 const hdr=Buffer.alloc(16+20*docs.length);hdr.write('JSAV');hdr.writeUInt32LE(docs.length,8);
 let off=hdr.length;
 const bodies=docs.map(([sec,doc],i)=>{const body=Buffer.from(doc);hdr.writeUInt32LE(sec,16+i*20);hdr.writeUInt32LE(off,28+i*20);hdr.writeUInt32LE(body.length,32+i*20);off+=body.length;return body;});
 return Buffer.concat([hdr,...bodies]);
}
function read(buf){
 const p=spawnSync('python',['-B','-c',py,server],{input:buf,encoding:'utf8'});assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);
}
function given(...rows){return jsav([C,doc(...rows)]);}
function complete(id=a){return all.map(k=>pair(id,k));}
test('exact unsigned ContentId winner at exact pool only',()=>{
 assert.deepEqual(read(given(row(pool,...complete()))),{'race-055':true});
 assert.deepEqual(read(given(row(pool,...complete(),pair(a,dnf)))),{'race-055':true}); // cumulative win despite later DNF
 assert.deepEqual(read(given(row(pool,pair(a,finish),pair(a,third),pair(a,second)))),{});
 assert.deepEqual(read(given(row(pool,pair(a,first)))),{});
 assert.deepEqual(read(given(row('0x1f34d7c2',...complete()))),{});
 assert.deepEqual(read(given(row(pool,...complete(b)))),{}); // adjacent u64 beyond JS precision
 assert.deepEqual(read(given(row(pool,...complete('13025858227868371125')))),{}); // wrong pool for Long Loop
 assert.deepEqual(read(given(row(pool,pair(a,first),pair(b,finish),pair(b,third),pair(b,second)))),{});
});
test('invalid duplicate or wrong typed source does not establish a win',()=>{
 for(const data of [
  given(row(pool,...complete(),pair(a,first))),
  given(row(pool,...complete()),row(pool)),
  given(row(pool,...complete('"'+a+'"'))),
  given(row(pool,...complete('18446744073709551616'))),
  jsav([C,doc(row(pool,...complete()))],[C,doc(row(pool,...complete()))]),
  jsav([0x1234,'{}']),
  Buffer.from('{}')
 ]) assert.deepEqual(read(data),{});
});

test('four additional exact race identities stay independent under exact pool + u64 states',()=>{
 const vc='0x84f50707', ll='0x1f34d7c2', ids=['521774534752102351','5902656830207047447','2413104552787650522'];
 for(const [i,pin] of ['race-040','race-041','race-047'].entries()){
  assert.deepEqual(read(given(row(vc,...complete(ids[i])))),{[pin]:true});
  assert.deepEqual(read(given(row(pool,...complete(ids[i])))),{});
  assert.deepEqual(read(given(row(vc,pair(ids[i],first)))),{});
 }
 assert.deepEqual(read(given(row(ll,...complete('13025858227868371125')))),{}); // Long Loop also requires exact stat
 assert.deepEqual(read(given(row(vc,...complete(ids[0]),...complete(ids[2]),pair(ids[2],dnf)))),{'race-040':true,'race-047':true});
});

function stat(v, type='$0x40ee3695', duplicate=false, owner=0x5b5eeffe){
 const x={'$0x50983a95':[0x2984a514],'$0x592f1d24':[0xaad55c3d],'$0xe93457ea':[owner]};
 const row=n=>({'$0x92f37a48':Array(n).fill(0),'$0x4d20ff5b':Array(n).fill(0),'$0x46be9d78':Array(n).fill(0),'$0x450ce2f0':Array(n).fill(v)});
 x[type]=row(duplicate?2:1);return JSON.stringify({'$0x7a47cb05':{'$0x0635cbd9':x}});
}
test('Long Loop requires exact unique same-save u32 positive stat; other race proofs remain independent',()=>{
 const ll='0x1f34d7c2', cc=doc(row(ll,...complete('13025858227868371125')),row(pool,...complete()));
 for(const [raw,want] of [[stat(1),{'race-033':true,'race-055':true}],[stat(0),{'race-055':true}],
    [stat(1,'$0x085ee24c'),{'race-055':true}],[stat(1,'$0x40ee3695',true),{'race-055':true}],
    [stat(1,'$0x40ee3695',false,1),{'race-055':true}],[stat(4294967296),{'race-055':true}]])
   assert.deepEqual(read(jsav([C,cc],[0x0635cbd9,raw])),want);
 assert.deepEqual(read(jsav([0x0635cbd9,stat(1)])),{});
});
test('Full current logical catalog exact title/series/anchor and save-only namespace guard',()=>{
 const {loadOverlayPinsCatalog}=require('../live_action_matcher'),{bindReviewed,acceptsProgress}=require('../completion_links');
 const pins=loadOverlayPinsCatalog(null,[],path.resolve(server,'../vendor/gta6-weapons-data/extra_pois.json'));
 const proof=bindReviewed(pins), rows=proof.links.filter(x=>x.kind==='ordinaryRace');
 assert.equal(rows.length,40);
 for(const r of rows){
   const key='race:'+r.id;
   const good={hash:key,category:'ordinaryRaces',source:'save_parser',collected:true};
   assert.equal(acceptsProgress(key,good,'save_parser',true),true);
   assert.equal(acceptsProgress(key,good,'runtime_hook',false),false);
   assert.equal(acceptsProgress(key,{...good,category:'collectibles'},'save_parser',true),false);
   assert.equal(proof.complete(r,new Map([[key,good]])),true);
   assert.equal(proof.complete(r,new Map([[key,{...good,source:'runtime_hook'}]])),false);
   for(const changed of [{name:r.title+' other'},{wx:r.legacyXY[0]+1},{c:'race-challenges'}]){
    const b=bindReviewed(pins.map(p=>p.id===r.id?{...p,...changed}:p));
    assert.equal(b.links.some(row=>row.id===r.id),false);
    assert.equal(b.bindings[r.id],'');
   }
 }
});

test('actual save watcher HTTP and overlay retain only exact ordinary race wins in the proper slot',async t=>{
  const fs=require('node:fs'),os=require('node:os'),{execFileSync}=require('node:child_process');
  const {createServer}=require('../index');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-race-pools-')),source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,
    enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),base='http://127.0.0.1:'+addr.httpPort;
  const rows=[...require('../reviewed_race_pool_links.json').rows,...require('../reviewed_race_last_result_links.json').rows,...require('../reviewed_race_stat_links.json').rows];
  const stats=(val)=>execFileSync('python',['-B','-c',[
    'import sys','sys.path[:0]=[sys.argv[1],sys.argv[2]]','import synth',
    "sys.stdout.buffer.write(synth.stats_section([('float','totalprogressmade',0,'story000',17.5),('u32','raceswon',0xaad55c3d,'story000',int(sys.argv[3]))]))"
  ].join('\n'),server,path.resolve(server,'../vendor/save-garage/tests'),String(val)]);
  const valid=stats(1),zero=stats(0);
  let time=100;
  const snapshot=(raw,stat=zero)=>jsav([C,raw],[0x0635cbd9,stat]);
  async function write(slot,file){const dest=path.join(source,slot+'.sav');fs.writeFileSync(dest,file);fs.utimesSync(dest,++time,time);await srv.saveWatcher.scanNow();}
  async function found(expected=[]){
    const p=await (await fetch(base+'/api/progress')).json();
    assert.deepEqual(p.reviewedCompletion.found.filter(id=>rows.some(r=>r.id===id)).sort(),[...expected].sort());
    const pins=(await (await fetch(base+'/api/overlay/pins?full=1')).json()).pins;
    for(const r of rows)assert.equal(pins.find(p=>p.id===r.id).f,expected.includes(r.id)?1:0,r.id);
    for(const item of p.items.filter(x=>x.category==='ordinaryRaces')) {
      assert.equal(item.source,'save_parser');
      assert.ok(expected.includes(item.hash.slice(5)));
    }
  }
  const exact=[
    ['race-040','0x84f50707','521774534752102351'],
    ['race-041','0x84f50707','5902656830207047447'],
    ['race-047','0x84f50707','2413104552787650522'],
    ['race-033','0x1f34d7c2','13025858227868371125'],
    ['race-055',pool,a],
  ];

  for(const r of require('../reviewed_race_pool_links.json').rows.slice(5))exact.push([r.id,'0x'+r.pool,String(BigInt('0x'+r.contentId))]);
  await write('baseline',snapshot(doc()));await found();
  for(const [pin,p,id] of exact){
    await write(pin,snapshot(doc(row(p,...complete(id))),pin==='race-033'?valid:zero));
    await found([pin]);
  }

  const R=0xc5c89169;
  const lastRows=require('../reviewed_race_last_result_links.json').rows;
  const persistent=(...rows)=>JSON.stringify({'$0x24d043f2':{'$0xc5c89169':{'$0x45a134ec':{'$0x0924889d':rows}}}});
  const lastRow=(key,v)=>({'$0x6098a50e':{'$data':'0x'+key},'$0xf4e53011':v});
  const snapLast=(...rows)=>jsav([R,persistent(...rows)],[0x0635cbd9,zero]);
  for(const r of lastRows){
    await write(r.id,snapLast(lastRow(r.resultKey,0x6d65fff1)));
    await found([r.id]);
  }
  const last=lastRows.at(-1), lr=last.resultKey;
  // Fresh imported slot with historical wins despite a later DNF; one exact per-course stat only.
  const raceStats=rows=>execFileSync('python',['-B','-c',[
    'import sys,json','sys.path[:0]=[sys.argv[1],sys.argv[2]]','import synth',
    "r=[(typ,base,int(q,16),owner,v) for typ,base,q,owner,v in json.loads(sys.argv[3])];sys.stdout.buffer.write(synth.stats_section([('float','totalprogressmade',0,'story000',17.5)]+r))"
  ].join('\n'),server,path.resolve(server,'../vendor/save-garage/tests'),JSON.stringify(rows)]);
  const statRow=(r,v=1,typ='u32',owner='story000',base='raceswon')=>[typ,base,r.fallbackStat.qualifier,owner,v];
  const fallback=(rows,stats)=>jsav([R,persistent(...rows)],[0x0635cbd9,stats]);
  const dnfResult=0xd56f86b2|0;
  for(const r of lastRows){
    await write('historical-'+r.id,fallback([lastRow(r.resultKey,dnfResult)],raceStats([statRow(r)])));
    await found([r.id]);
  }
  // All 29 result/stat pairs in one same-save full table retain distinct stable proof IDs.
  await write('historical-all',fallback(lastRows.map(r=>lastRow(r.resultKey,dnfResult)),raceStats(lastRows.map(r=>statRow(r)))));
  await found(lastRows.map(r=>r.id));
  const rr=lastRows[0], rx=lastRows[1], good=statRow(rr);
  for(const [i,result] of [0x7437b693,0xafe8c284|0,0x5bf7f75e].entries()){
    await write('historical-enum-'+i,fallback([lastRow(rr.resultKey,result)],raceStats([good])));await found([rr.id]);
  }
  const exactLoss=lastRow(rr.resultKey,dnfResult);
  const controls=[
    [[],[good]], // missing exact same-save result
    [[lastRow(rr.resultKey,1)],[good]], // unrecognized result
    [[exactLoss],[statRow(rr,0)]], // zero stat
    [[exactLoss],[statRow(rx)]], // wrong course qualifier
    [[exactLoss],[statRow(rr,1,'u8')]], // wrong type
    [[exactLoss],[statRow(rr,1,'u32','charlucia')]], // wrong owner
    [[exactLoss],[statRow(rr,1,'u32','story000','raceslost')]], // wrong base
    [[exactLoss],[good,good]], // duplicate exact row
    [[exactLoss],[good,statRow(rr,0)]], // conflicting duplicate
    [[exactLoss],[good,statRow(rr,1,'u8')]], // cross-type duplicate
    [[exactLoss,exactLoss],[good]], // duplicate result row
  ];
  for(const [i,[lr,st]] of controls.entries()){
    await write('historical-wrong-'+i,fallback(lr,raceStats(st)));await found();
  }
  await write('historical-no-section',jsav([0x0635cbd9,raceStats([good])]));await found();
  // First remains independent even when matching stats conflict or are absent.
  await write('first-with-conflict',fallback([lastRow(rr.resultKey,0x6d65fff1)],raceStats([good,good])));await found([rr.id]);
  // Basic Loop CCW: time was observed even after fifth; only exact same-save wins plus time mark.
  const basicStat=(v,type='u32',owner='story000',duplicate=false)=>execFileSync('python',['-B','-c',[
    'import sys','sys.path[:0]=[sys.argv[1],sys.argv[2]]','import synth',
    "r=[(sys.argv[4],'raceswon',0x968b33a9,sys.argv[5],int(sys.argv[3]))];r+=r if sys.argv[6]=='true' else [];sys.stdout.buffer.write(synth.stats_section([('float','totalprogressmade',0,'story000',17.5)]+r))"
  ].join('\n'),server,path.resolve(server,'../vendor/save-garage/tests'),String(v),type,owner,String(duplicate)]);
  const basic=(time,stats)=>jsav([R,persistent(lastRow('e1ecbfe3',time))],[0x0635cbd9,stats]);
  await write('basic-win',basic(165014,basicStat(1)));await found(['race-038']);
  await write('basic-win',basic(165014,basicStat(0)));await found(['race-038']);
  for(const [i,t,st] of [[0,165014,basicStat(0)],[1,0,basicStat(1)],[2,-1,basicStat(1)],[3,165014,basicStat(1,'u8')],[4,165014,basicStat(1,'u32','charlucia')],[5,165014,basicStat(1,'u32','story000',true)],[6,165014,valid]]){
    await write('basic-wrong-'+i,basic(t,st));await found();
  }
  await write('basic-only-stat',jsav([0x0635cbd9,basicStat(1)]));await found();
  // Make the last-route win current again for the same-slot preservation test below.
  await write(last.id,snapLast(lastRow(lr,0x6d65fff1)));await found([last.id]);
  await write(last.id,snapLast(lastRow(lr,0x7437b693)));await found([last.id]);
  await write('last-dnf',snapLast(lastRow(lr,0xd56f86b2|0)));await found();
  for(const [i,rs] of [[1,[lastRow(lr,'1835401201')]], [2,[lastRow(lr,true)]],[3,[lastRow(lr,0x6d65fff1),lastRow(lr,0x6d65fff1)]],[4,[lastRow('00000000',0x6d65fff1)]],[5,[lastRow('0da211e9',0x6d65fff1)]]]){
    await write('last-bad-'+i,snapLast(...rs));await found();
  }
  // Existing win survives an incomplete/DNF-only same-slot save, never crosses a slot.
  await write('race-055',snapshot(doc(row(pool,...complete()))));await found(['race-055']);
  await write('race-055',snapshot(doc(row(pool,pair(a,dnf)))));await found(['race-055']);
  await write('dnf-only',snapshot(doc(row(pool,pair(a,dnf)))));await found();
  await write('wrong-u64',snapshot(doc(row(pool,...complete(b)))));await found();
  await write('wrong-stat',snapshot(doc(row('0x1f34d7c2',...complete('13025858227868371125')))));await found();
  for(const category of ['ordinaryRaces','collectibles']){
    srv.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category,source:'save_parser',
      item_hash:'race:race-040',native_id:'0x073db72cc4be67cf',collected:true})),{address:'127.0.0.1'});
  }
  await found();
  // Valid proofs in either family survive a malformed independent family.
  await write('mixed-pool',jsav([C,doc(row(pool,...complete()))],[R,persistent(lastRow(lr,true))],[0x0635cbd9,zero]));
  await found(['race-055']);
  await write('mixed-last',jsav([C,doc(row(pool,...complete(),pair(a,first)))],[R,persistent(lastRow(lr,0x6d65fff1))],[0x0635cbd9,zero]));
  await found([last.id]);
  // Explicit manual check remains independent from the save-only proof.
  const manualId='race-042';
  const toggle=await fetch(base+'/api/overlay/pin-toggle',{method:'POST',headers:{Origin:base,'content-type':'application/json'},body:JSON.stringify({id:manualId,found:true})});
  assert.equal(toggle.status,200);
  await write('mixed-last',snapLast(lastRow(lr,0xd56f86b2|0)));
  const manualPins=(await (await fetch(base+'/api/overlay/pins?full=1')).json()).pins;
  assert.equal(manualPins.find(p=>p.id===manualId).f,1);
  assert.equal(manualPins.find(p=>p.id===last.id).f,1);
  const postManual=await (await fetch(base+'/api/progress')).json();
  assert.ok(!postManual.reviewedCompletion.found.includes(manualId));
});

test('last-result strict reader refuses typed aliases and accepts independent well-formed unsigned-key i32 records',()=>{
 const R=0xc5c89169, k='b4c441aa';
 const row=(id,val)=>'{"$0x6098a50e":{"$data":"0x'+id+'"},"$0xf4e53011":'+val+'}';
 const doc=(...rows)=>'{"$0x24d043f2":{"$0xc5c89169":{"$0x45a134ec":{"$0x0924889d":['+rows.join(',')+']}}}}';
 const readLast=(buf)=>{
  const p=spawnSync('python',['-B','-c',py.replace('race_pool_evidence import reviewed_race_pool_flags','race_last_result_evidence import reviewed_race_last_result_flags'),server],{input:buf,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);
 };
 assert.deepEqual(readLast(jsav([R,doc(row(k,0x6d65fff1),row('abcdef12',-1),row('00000000',1))])),{'race-042':true});
 assert.deepEqual(readLast(jsav([R,doc(row(k,0x6d65fff1),row('00000000',1),row('00000000',2))])),{});
 assert.deepEqual(readLast(jsav([R,doc(row('4e240f35',0x6d65fff1),row('f3b0fb25',0x6d65fff1))])),{'race-045':true,'race-023':true});
 for(const raw of [
   doc(row(k,'1835401201.0')),doc(row(k,'true')),doc(row(k,2147483648)),
   doc(row(k,0x6d65fff1),row(k.toUpperCase(),0x6d65fff1)),
   doc(row(k,0x6d65fff1).replace('"$data":','"other":')),
   doc(row(k,0x6d65fff1)).replace('"$0x45a134ec":','"alias":'),
   doc(row('00000000',0x6d65fff1)),
   doc(row('fd177638',0x6d65fff1)),doc(row('0da211e9',0x6d65fff1)),
 ])assert.deepEqual(readLast(jsav([R,raw])),{});
 assert.deepEqual(readLast(jsav([R,doc(row(k,0x6d65fff1))],[R,doc(row(k,0x6d65fff1))])),{});
});
