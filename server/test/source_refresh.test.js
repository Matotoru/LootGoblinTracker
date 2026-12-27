'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const vm=require('node:vm');
const {match}=require('../../scripts/match-encounters');const {preciseExtra}=require('../place_positions');const {loadOverlayPinsCatalog,loadLiveActionPins}=require('../live_action_matcher');const precision=require('../place_precision.json');const extra=require('../../vendor/gta6-weapons-data/extra_pois.json');const aliases=require('../../dashboard/pin_aliases');
const candidates=[
 ['random-event-1200','encounter_d52ab15d','paleo_bro',[-2457.36474609375,6186.6201171875,151.19277954101562],'encounter_d52ab15d'],
 ['random-event-1163','lmosqk','sobriety_test',[1585.1263427734375,1376.2432861328125,2.56187105178833],'encounter_a16661dd'],
 ['random-event-1207','749idc','sobriety_test',[-1110.2537841796875,-2077.191650390625,2.4212679862976074],'encounter_76505acb'],
 ['random-event-268','5bn4q1','package_delivery',[-1443.0142822265625,-924.897216796875,12.637215614318848],'encounter_6a552a00'],
 ['random-event-414','b8btgv','bridge_jumpers',[-4860.90869140625,894.3738403320312,9.9147367477417],'encounter_241bfb18'],
 ['random-event-982','yiyk60','bridge_jumpers',[-5035.78955078125,4541.5322265625,19.067974090576172],'encounter_72889fcf'],
 ['random-event-354','1lw6c3w','couch_trap',[-1079.2646484375,781.0671997070312,4.485278129577637],'encounter_8624cdf6'],
 ['random-event-1210','osp8d3','dirty_cops',[-2811.910400390625,-3304.130126953125,4.483864784240723],'encounter_adb6f441'],
 ['random-event-491','encounter_c264fedd','paleo_bro',[-4963.53857421875,7112.9462890625,9.155989646911621],'encounter_c264fedd'],
 ['random-event-473','kkhr6s','sobriety_test',[-470.04052734375,87.79649353027344,2.051258087158203],'encounter_196aff8d'],
 ['random-event-1081','bmtlql','broken_down_car',[-5732.88037109375,3296.51123046875,65.15406036376953],'encounter_261d7479'],
 ['random-event-402','169jzrs','m7_initiation',[-2828.168701171875,-3524.870361328125,5.738684177398682],'encounter_25085180'],
 ['random-event-715','ra1fak','broken_down_car',[-1486.3331298828125,5373.02783203125,27.9334659576416],'encounter_55a3dedb'],
 ['random-event-1186','7wl4ew','skunk_ape_traces',[-4650.6142578125,-3567.891357421875,3.6806728839874268],'encounter_2b30fa7f'] ];
test('fourteen reviewed encounter destinations are location only, not live proof',()=>{
 const catalog=loadOverlayPinsCatalog(),live=loadLiveActionPins();
 assert.equal(catalog.filter(p=>p.c==='encounters').length,1219);
 assert.equal(Object.values(precision.links).filter(v=>v[0]==='encounters').length,169);
 assert.deepEqual(precision.links['random-event-218'],['encounters','18h6se7',-2526,-3488]);
 assert.equal(precision.links['random-event-1151'],undefined);
 for(const [id,target,family,[x,y,z],key] of candidates){
  const pin=extra.find(p=>p.id===id);assert(pin);const fixture={...precision,links:{...precision.links}};delete fixture.links[id];
  const marker={key,x,y,z};const groups=[{key:'random_encounter_'+family,markers:[marker]}];
  assert.deepEqual(precision.links[id],[...match(groups,extra,fixture)[id].link,pin.name]);
  const xyz=precision.places.encounters[target]||precision.nativeEncounters[target];
  const fixed=preciseExtra(pin);assert.deepEqual([fixed.wx,fixed.wy,fixed.wz],xyz);
  assert.equal(preciseExtra({...pin,name:'wrong event'}).wx,pin.wx);
  assert.equal(catalog.filter(q=>q.id===id).length,1);assert.equal(catalog.find(q=>q.id===id).gh,'');
  assert(!live.some(q=>q.id===id||q.id===target));
  assert.deepEqual(match(groups,[pin,{...pin,id:'random-event-test'}],fixture),{});
  assert.deepEqual(match([{...groups[0],markers:[marker,{...marker,key:'other'}]}],[pin],fixture),{});
  assert.deepEqual(match([{...groups[0],key:'random_encounter_bear_encounter'}],[pin],fixture),{});
  if(['package_delivery','bridge_jumpers','couch_trap','dirty_cops'].includes(family)||['random-event-491','random-event-473','random-event-1081'].includes(id))assert.deepEqual(match(groups,[{...pin,desc:'wrong'}],fixture),{});
 }
});
test('mission reward rows remain gallery-only, no physical points',()=>{
 const rows=require('../../vendor/gta6-weapons-data/unique_weapons.json');const weaponLocations=require('../../dashboard/weapon_locations');const {unlockHint}=require('../../dashboard/collection');const keys=[['unique-weapon-100','65761b58','Cooties'],['unique-weapon-101','9b775a81','Photo/Shoot'],['unique-weapon-102','71500633','Photo/Shoot']];
 const variants=keys.map(([id,hash])=>({id:hash,label:rows.find(r=>r.id===id).name}));const actual=weaponLocations(rows,variants,{},v=>v);const fallback=weaponLocations(rows,[],{},v=>v);
 for(const [id,hash,mission] of keys){assert(rows.some(r=>r.id===id&&r.kitHash===hash));assert.equal(actual.find(r=>r.hash===hash).locations.length,0);assert.equal(fallback.find(r=>r.hash===hash).locations.length,0);assert.match(unlockHint('weapons',hash,'en'),new RegExp(mission));assert(!loadOverlayPinsCatalog().some(r=>r.id===id));}
});
const from='treasure-062',to='treasure-009';const make=(id,collected=true,source='manual')=>({itemKey:'collectibles:'+id,category:'collectibles',item_hash:id,collected,source,slotId:'offline',updatedAt:10});
test('retired duplicate transfers explicit manual correction only, preserving old and destination rejection',t=>{
 assert.equal(aliases.canonical(from),from);assert.deepEqual(aliases.mergeMarks({[from]:true,[to]:false}),{[from]:true,[to]:false});assert.deepEqual(aliases.mergeMarks({[from]:false}),{[from]:false,[to]:false});const old=make(from),veto=make(to,false),auto=make(from,true,'runtime_hook');
 assert.deepEqual(aliases.mergeRecords([old,veto]),[old,veto]);assert.deepEqual(aliases.mergeRecords([auto]),[auto]);assert.deepEqual(aliases.mergeRecords([old]),[old,{...old,itemKey:'collectibles:'+to,item_hash:to,retiredManualFrom:from}]);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-retired-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const {createManualProgress}=require('../manual_progress');fs.writeFileSync(path.join(dir,'manual-progress.json'),JSON.stringify({profile:'default',gameSync:true,scopes:{'["default","one"]':{[from]:true,[to]:false},'["default","two"]':{[from]:true,'gang-compound-002':true}}}));const db=createManualProgress(dir);assert.deepEqual(db.current('one'),{[from]:true,[to]:false});assert.deepEqual(db.current('two'),{[from]:true,[to]:true,'gang-compound-002':true});const updated={...db.current('two'),[to]:false};db.save('default','two',true,updated);assert.deepEqual(createManualProgress(dir).current('two'),updated);
});
test('actual browser fallback import retains explicit false against synthesized retired row',async()=>{
 const data=new Map();const win={localStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},PinAliases:aliases};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../dashboard/db.js'),'utf8'),{window:win,console});const db=win.VodkaDB;
 await db.setProgressItem(make(to,false));await db.importAllData({progress:[make(from,true),make('gang-compound-002',true)]});let rows=await db.getAllProgress();assert.equal(rows.find(r=>r.itemKey==='collectibles:'+to).collected,false);assert.equal(rows.find(r=>r.itemKey==='collectibles:'+from).collected,true);assert.equal(rows.find(r=>r.itemKey==='collectibles:gang-compound-002').collected,true);
 const isolated=new Map();const win2={localStorage:{getItem:k=>isolated.get(k)||null,setItem:(k,v)=>isolated.set(k,String(v)),removeItem:k=>isolated.delete(k)},PinAliases:aliases};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../dashboard/db.js'),'utf8'),{window:win2,console});await win2.VodkaDB.importAllData({progress:[make(from,true,'runtime_hook')]});rows=await win2.VodkaDB.getAllProgress();assert(!rows.some(r=>r.itemKey==='collectibles:'+to));
});
