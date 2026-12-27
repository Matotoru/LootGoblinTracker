'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {once}=require('node:events');
const {WebSocket}=require('ws');
const {createServer}=require('../index');
const id='random-event-001', another='random-event-002';
async function fixture(t, legacy) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-encounters-'));
  const file=path.join(dir,'manual-progress.json');
  if (legacy) fs.writeFileSync(file,JSON.stringify(legacy));
  let srv, info, base;
  t.after(async()=>{if(srv)await srv.stop();fs.rmSync(dir,{recursive:true,force:true});});
  async function restart(){
    if(srv)await srv.stop();
    srv=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
      enableSaveWatcher:false,enableAutoPluginSync:false,configPath:path.join(dir,'config.json')});
    info=await srv.start();base='http://127.0.0.1:'+info.httpPort;
  }
  await restart();
  async function request(url,body){
    const res=await fetch(base+url,{method:body?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})});
    return {status:res.status,data:await res.json()};
  }
  const pins=async()=>{const r=await request('/api/overlay/pins?full=1');assert.equal(r.status,200);return r.data;};
  const post=async(body,endpoint='pin-toggle',expected=200)=>{
    const r=await request('/api/overlay/'+endpoint,body);assert.equal(r.status,expected,JSON.stringify(body));return r.data;
  };
  async function scope(){const {profile,slot,gameSync,scopeVersion}=await pins();return {profile,slot,gameSync,scopeVersion};}
  const typed=async(status,overrides={},expected=200)=>post({...await scope(),id,encounterStatus:status,found:status===2,...overrides},'pin-toggle',expected);
  const state=async(wanted=id)=>{const p=(await pins()).pins.find(p=>p.id===wanted);return [p.encounterStatus,p.f];};
  return {dir,file,restart,pins,post,scope,typed,state,get server(){return srv;},
    socket:()=>new WebSocket('ws://127.0.0.1:'+info.wsPort+'/?role=dashboard',{origin:base})};
}
test('all random events have independent three states, valid scoped changes, no automatic guessing or other category credit',async t=>{
  const f=await fixture(t);
  const ps=(await f.pins()).pins.filter(p=>p.c==='encounters');
  assert.equal(ps.length,1219);
  assert.equal(new Set(ps.map(p=>p.id)).size,ps.length);
  assert.ok(ps.every(p=>/^random-event-\d{3,}$/.test(p.id)&&p.encounterStatus===0&&p.f===0));
  const other=(await f.pins()).pins.find(p=>p.c==='flamingos');
  assert.equal(Object.hasOwn(other,'encounterStatus'),false);
  for (const value of [-1,3,1.5,'1',null,true]) {
    await f.typed(value,{},400);
  }
  for(const [patch,code] of [[{found:true},400],[{id:other.id},400],[{slot:'stale'},409],
    [{profile:'other'},409],[{gameSync:false},409],[{profile:null},400],[{gameSync:undefined},400],[{slot:undefined},400],[{scopeVersion:undefined},400],[{scopeVersion:'stale'},409]]) {
    await f.typed(1,patch,code);
  }
  assert.deepEqual(await f.state(),[0,0]);assert.equal((await f.pins()).pins.find(p=>p.id===other.id).f,0);
  const ws=f.socket();t.after(()=>ws.terminate());await once(ws,'open');
  const event=new Promise(resolve=>{
    ws.on('message',raw=>{const msg=JSON.parse(raw);if(msg.type==='overlay_manual_toggle'&&msg.id===id)resolve(msg);});
  });
  assert.equal((await f.typed(1)).encounterStatus,1);
  const msg=await event;
  assert.equal(msg.encounterStatus,1);assert.equal(msg.found,false);assert.equal(msg.gameSync,true);
  assert.deepEqual(await f.state(),[1,0]);assert.deepEqual(await f.state(another),[0,0]);
  for(const packet of [
    {type:'progress_update',category:'encounters',item_hash:id,collected:true},
    {type:'progress_update',source:'random_event',category:'missions',item_hash:id,collected:true},
    {type:'telemetry',x:ps[0].wx,y:ps[0].wy,z:ps[0].wz},
  ]) f.server.udpSocket.emit('message',Buffer.from(JSON.stringify(packet)),{address:'127.0.0.1'});
  assert.deepEqual(await f.state(),[1,0]);
  assert.equal((await f.typed(2)).found,true);assert.deepEqual(await f.state(),[2,1]);
  await f.typed(0);assert.deepEqual(await f.state(),[0,0]);
});
test('legacy booleans, typed status, seeds and reset are persisted and isolated across slots, profiles and offline',async t=>{
  const f=await fixture(t,{profile:'default',gameSync:true,scopes:{[JSON.stringify(['default',null])]:{[id]:true,[another]:false}}});
  assert.deepEqual(await f.state(),[2,1]);assert.deepEqual(await f.state(another),[0,0]);
  await f.typed(1);
  const oldScope=await f.scope();
  await f.restart();assert.deepEqual(await f.state(),[1,0]);
  await f.typed(2,{scopeVersion:oldScope.scopeVersion},409);
  const preSwitchScope=await f.scope();
  await f.post({id:another,found:true});assert.deepEqual(await f.state(another),[2,1]);
  await f.post({profile:'second',slot:null,gameSync:true},'manual');assert.deepEqual(await f.state(),[0,0]);
  await f.typed(2);
  await f.post({profile:'default',slot:null,gameSync:true},'manual');assert.deepEqual(await f.state(),[1,0]);
  await f.typed(2,{scopeVersion:preSwitchScope.scopeVersion},409);
  await f.post({profile:'default',slot:null,gameSync:false},'manual');assert.deepEqual(await f.state(),[0,0]);
  await f.typed(2);assert.deepEqual(await f.state(),[2,1]);
  await f.post({profile:'default',slot:null,gameSync:true},'manual');assert.deepEqual(await f.state(),[1,0]);
  const preSlotScope=await f.scope();
  f.server.saveWatcher.resetSlot('slotB');assert.deepEqual(await f.state(),[0,0]);
  await f.typed(1,{slot:null},409);
  const third='random-event-003';
  await f.post({profile:'default',slot:'slotB',gameSync:true,seed:{[id]:false,[another]:true,[third]:true},
    seedEncounterStatuses:{[id]:1,[another]:1,[third]:2},seedTimes:{[id]:Date.now(),[another]:Date.now(),[third]:Date.now()}},'manual');
  assert.deepEqual(await f.state(),[1,0]);assert.deepEqual(await f.state(another),[0,0]);assert.deepEqual(await f.state(third),[2,1]);
  f.server.saveWatcher.resetSlot(null);assert.deepEqual(await f.state(),[1,0]);
  await f.typed(2,{scopeVersion:preSlotScope.scopeVersion},409);
  const preResetScope=await f.scope();
  const reset=await f.post({profile:'default',slot:null,gameSync:true,reset:true},'manual');
  assert.deepEqual(reset.encounterStatuses,{});
  await f.typed(2,{scopeVersion:preResetScope.scopeVersion},409);
  assert.deepEqual(await f.state(),[0,0]);assert.deepEqual(await f.state(another),[0,0]);
  await f.post({profile:'default',slot:null,seed:{[id]:false},seedEncounterStatuses:{[id]:1},seedTimes:{[id]:1}},'manual');
  assert.deepEqual(await f.state(),[0,0],'pre-reset browser seed cannot restore event state');
  await f.post({profile:'default',slot:null,gameSync:false},'manual');assert.deepEqual(await f.state(),[0,0],'reset clears offline scope too');
  await f.post({profile:'second',slot:null,gameSync:true},'manual');assert.deepEqual(await f.state(),[2,1],'other profile untouched');
  await f.restart();assert.deepEqual(await f.state(),[2,1]);
});
test('invalid saved typed encounter status is not overwritten',async t=>{
  const legacy={profile:'default',gameSync:true,scopes:{},encounterScopes:{[JSON.stringify(['default',null])]:{[id]:17}}};
  const f=await fixture(t,legacy);
  await f.typed(1,{},500);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file,'utf8')),legacy);
});

test('reviewed one-time group validates every exact current pin and rejects conflicting or changed definitions',()=>{
  const {readEncounterGroups,readRawEncounters,bindEncounterGroups}=require('../encounter_groups');
  const doc=readEncounterGroups(),raw=readRawEncounters();
  const catalog=require('../live_action_matcher').loadOverlayPinsCatalog();
  const group=doc.groups.find(g=>g.id==='no-paws-clause'), members=group.pins.map(p=>p.id);
  const bind=(document=doc,rows=catalog,rawRows=raw)=>bindEncounterGroups(document,rows,rawRows);
  const ok=bind();
  assert.equal(ok.publicGroups.length,1);assert.equal(ok.publicGroups[0].pins.length,4);
  assert.deepEqual(ok.affected(members[0]),members);
  assert.equal(ok.publicGroups[0].auto,true);
  for(const id of ['random-event-337','random-event-1119'])assert.deepEqual(ok.affected(id),[id]);
  function mutate(fn){const value=structuredClone(doc);fn(value.groups[0],value);return value;}
  for(const document of [
    mutate(g=>g.repeatable=true),mutate(g=>g.pins[0].name='Different event'),
    mutate(g=>g.pins[0].xyz[0]+=0.02),mutate(g=>g.pins[0].xyz[2]+=0.02),
    mutate(g=>g.proof.rawDescriptions[members[0]]='Changed event'),
    mutate(g=>g.proof.sources=[]),mutate(g=>g.pins.push({...g.pins[0]})),
    mutate((g,d)=>d.groups.push({...g,id:'another-group'})),
    mutate((g,d)=>d.groups.push({...g})),
  ])assert.equal(bind(document).groups.size,0);
  assert.equal(bind(doc,catalog.map(p=>p.id===members[0]?{...p,wz:p.wz+0.02}:p)).groups.size,0);
  assert.equal(bind(doc,catalog.filter(p=>p.id!==members[0])).groups.size,0);
  assert.equal(bind(doc,catalog.concat(catalog.find(p=>p.id===members[0]))).groups.size,0);
  assert.equal(bind(doc,catalog,raw.map(p=>p.id===members[0]?{...p,desc:'Changed source description'}:p)).groups.size,0);
  assert.equal(bind(doc,catalog,raw.concat(raw.find(p=>p.id===members[0]))).groups.size,0);
  assert.equal(bind(mutate(g=>g.statusEvidence.kind='unverified')).publicGroups[0].auto,false);
});
test('one-off alternate starts share one explicit manual state, preserve legacy maximum, and scope/reset together',async t=>{
  const members=['random-event-065','random-event-336','random-event-357','random-event-360'];
  const scopeKey=JSON.stringify(['default',null]);
  const f=await fixture(t,{profile:'default',gameSync:true,scopes:{[scopeKey]:{[members[0]]:true,[members[1]]:false}},
    encounterScopes:{[scopeKey]:{[members[2]]:1}}});
  async function check(status){
    const pins=(await f.pins()).pins.filter(p=>p.c==='encounters');
    assert.equal(pins.length,1219);
    assert.equal(new Set(pins.map(p=>p.encounterGroupId?'group:'+p.encounterGroupId:'pin:'+p.id)).size,1216);
    for(const id of members){
      const p=pins.find(p=>p.id===id);
      assert.equal(p.encounterGroupId,'no-paws-clause');assert.equal(p.encounterGroupName,'No Paws Clause');
      assert.equal(p.encounterGroupSize,4);assert.equal(p.encounterStatus,status);assert.equal(p.f,status===2?1:0);
    }
    for(const id of ['random-event-337','random-event-1119']){
      const p=pins.find(p=>p.id===id);assert.equal(p.encounterStatus,0);assert.equal(p.encounterGroupId,undefined);
    }
  }
  await check(2);
  const beforeMigration=await f.scope();
  const scope=await f.post({profile:'default',slot:null,gameSync:true},'manual');
  assert.notEqual(scope.scopeVersion,beforeMigration.scopeVersion);
  await f.typed(0,{id:members[1],scopeVersion:beforeMigration.scopeVersion},409);
  assert.deepEqual(members.map(id=>scope.encounterStatuses[id]),[2,2,2,2]);
  assert.deepEqual(members.map(id=>scope.marks[id]),[true,true,true,true]);
  const stored=JSON.parse(fs.readFileSync(f.file,'utf8'));
  assert.deepEqual(members.map(id=>stored.encounterScopes[scopeKey][id]),[2,2,2,2]);
  const ws=f.socket();t.after(()=>ws.terminate());await once(ws,'open');
  const event=new Promise(resolve=>{
    ws.on('message',raw=>{const msg=JSON.parse(raw);if(msg.type==='overlay_manual_toggle'&&msg.id===members[2])resolve(msg);});
  });
  const result=await f.typed(1,{id:members[2]});
  assert.equal(result.encounterGroupId,'no-paws-clause');assert.deepEqual(result.affectedIds,members);
  assert.deepEqual((await event).affectedIds,members);await check(1);
  await f.post({id:members[3],found:true});await check(2);
  await f.typed(0,{id:members[1]});await check(0);
  await f.typed(1,{id:members[0]});await f.restart();await check(1);
  await f.post({profile:'default',slot:null,gameSync:false},'manual');await check(0);
  await f.typed(2,{id:members[3]});await check(2);
  await f.post({profile:'default',slot:null,gameSync:true},'manual');await check(1);
  f.server.saveWatcher.resetSlot('other');await check(0);
  await f.typed(2,{id:members[3]});await check(2);
  f.server.saveWatcher.resetSlot(null);await check(1);
  await f.post({profile:'default',slot:null,gameSync:true,reset:true},'manual');await check(0);
  f.server.saveWatcher.resetSlot('other');await check(0);
});
test('one-off group accepts only parser-proven 1/2 on current save; explicit zero manual override and offline sync respected',async t=>{
  const f=await fixture(t),id='random-event-065',group='no-paws-clause';
  const save=states=>f.server.saveWatcher.onSaveParsed({extendedProgress:{encounterGroupStates:states}});
  assert.deepEqual(await f.state(id),[0,0]);
  f.server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'extended_progress_update',extendedProgress:{encounterGroupStates:{[group]:2}}})),{address:'127.0.0.1'});
  assert.deepEqual(await f.state(id),[0,0]);
  save({[group]:2,'unknown':2});assert.deepEqual(await f.state(id),[2,1]);
  save({[group]:0});save({[group]:'1'});save({});assert.deepEqual(await f.state(id),[2,1]);
  await f.post({profile:'default',slot:null,gameSync:false},'manual');assert.deepEqual(await f.state(id),[0,0]);
  await f.typed(1,{id});assert.deepEqual(await f.state(id),[1,0]);
  await f.post({profile:'default',slot:null,gameSync:true},'manual');assert.deepEqual(await f.state(id),[2,1]);
  await f.typed(0,{id});assert.deepEqual(await f.state(id),[0,0]);
  save({[group]:1});assert.deepEqual(await f.state(id),[0,0]);
  await f.post({profile:'default',slot:null,gameSync:true,reset:true},'manual');assert.deepEqual(await f.state(id),[1,0]);
  f.server.saveWatcher.resetSlot('new');assert.deepEqual(await f.state(id),[0,0]);
  save({[group]:2});assert.deepEqual(await f.state(id),[2,1]);
  f.server.saveWatcher.resetSlot(null);assert.deepEqual(await f.state(id),[0,0]);
});
