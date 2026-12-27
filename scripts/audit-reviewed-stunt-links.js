'use strict';
// Exact source key, save qualifier families and actual map records, not geometry inference.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),d=require('../server/reviewed_stunt_links.json');
const {scoopId}=require('../server/coordinate_feed');
const {loadOverlayPinsCatalog,joaat32Hex}=require('../server/live_action_matcher');
const {bindReviewed,acceptsProgress}=require('../server/completion_links');
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex');
for(const k of ['nativeStuntJumps','nativeAerialStunts','family','semantics']){
 const p=d.source[k];assert.equal(sha(p.file),p.sha256,k);
}
assert.equal(sha(d.source.map),d.source.mapSha256);
const family=fs.readFileSync(path.join(root,d.source.family.file),'utf8').replace(/\r/g,'');
const readFamily=n=>[...family.split('\n'+n+' = (')[1].split('\n)')[0].matchAll(/0x([0-9a-f]{8})/gi)].map(m=>m[1].toLowerCase());
const jump=readFamily('STUNT_JUMPS'),base=readFamily('BASE_JUMPS'),air=readFamily('BRIDGES_AND_KNIFE_FLIGHTS'),knife=readFamily('KNIFE_FLIGHTS');
const bridges=air.filter(h=>!knife.includes(h));
assert.deepEqual([jump.length,base.length,knife.length,bridges.length],[130,25,40,202]);
const header=fs.readFileSync(path.join(root,'plugin/cpp/progress_hashes.h'),'utf8');
const ordered=[...header.match(/kStuntHashes\[397\]\s*=\s*\{([\s\S]*?)\}/)[1].matchAll(/0x([0-9a-f]{8})u/gi)].map(m=>m[1].toLowerCase());
assert.deepEqual(ordered,[...jump,...base,...air]); // exact native boundary audited, not guessed ordinal.
assert.match(header,/kGroundStuntHashCount = 155;/);
const pts=require('../vendor/save-garage/ui/map/places.json').pts;
const pins=loadOverlayPinsCatalog(),byId=new Map(pins.map(p=>[p.id,p]));
const sets=[['stunt-jumps','native_stunt_jumps',d.source.nativeStuntJumps.file,jump],
 ['knife-flights','native_knife_flights',d.source.nativeAerialStunts.file,knife],
 ['under-bridges','native_under_bridges',d.source.nativeAerialStunts.file,bridges]];
const seen=new Set(),ids=new Set();
for(const [cat,grp,file,keys] of sets){
 const markers=JSON.parse(fs.readFileSync(path.join(root,file),'utf8')).find(g=>g.key===grp).markers;
 const actual=d.rows.filter(r=>r.category===cat);
 assert.equal(markers.length,keys.length);assert.equal(actual.length,keys.length);
 assert.deepEqual(new Set(actual.map(r=>r.hashes[0])),new Set(keys));
 for(const m of markers){
  const id=scoopId(m.key),r=actual.find(x=>x.id===id),p=byId.get(id),i=pts[cat].id.indexOf(id);
  assert.ok(r&&p&&i>=0&&!ids.has(id));ids.add(id);
  const h=cat==='stunt-jumps'?m.checklist[0].key.slice(-8):m.key.slice(-8);
  assert.ok(!seen.has(h));seen.add(h);assert.deepEqual(r.hashes,[h]);assert.equal(pts[cat].k[i],h);assert.equal(p.gh,h);
  assert.equal(pts[cat].t[i],p.name);assert.equal(r.title,p.name);
  assert.equal(r.sourceGroup,grp);assert.equal(r.nativeKey,m.key);assert.equal(r.status,'verified');
  assert.equal(r.baseHash,joaat32Hex('completionstate'));assert.equal(r.ownerHash,joaat32Hex('story000'));
  assert.deepEqual(r.xyz,[p.wx,p.wy,p.wz]);
  assert.ok([m.x,m.y,m.z].every((v,k)=>Math.abs(v-r.xyz[k])<.001));
  assert.equal(r.rule,cat==='stunt-jumps'?'story000-completionstate-exactly-1-or-3':'story000-completionstate-exactly-1');
 }
 const example=actual[0],p=byId.get(example.id),h=example.hashes[0],native_id='37fd10c1898043d5';
 for(const bad of [{nativeKey:null},{hashes:['deadbeef']},{title:'wrong'},{xyz:[0,0,0]},{ownerHash:'00000000'},{baseHash:'deadbeef'},{rule:'visit'}])
  assert.equal(bindReviewed([p],[{...example,...bad}]).links.length,0);
 assert.equal(acceptsProgress(h,{category:'collectibles',native_id,completion_state:1},'runtime_hook',false),false);
 assert.equal(acceptsProgress(h,{category:'stunts',native_id,completion_state:1},'runtime_hook',false),true);
 assert.equal(acceptsProgress(h,{category:'stunts',native_id,completion_state:2},'runtime_hook',false),false);
 assert.equal(acceptsProgress(h,{category:'stunts',native_id,completion_state:3},'runtime_hook',false),cat==='stunt-jumps');
 assert.equal(acceptsProgress(h,{category:'stunts',native_id},'runtime_hook',false),cat==='stunt-jumps');
 assert.equal(acceptsProgress(h,{category:'stunts',native_id,completion_state:'1'},'runtime_hook',false),false);
 assert.equal(acceptsProgress(h,{category:'stunts'},'save_parser',true),true);
}
assert.equal(ids.size,372);assert.equal(seen.size,372);assert.equal(bindReviewed(pins,d.rows).links.length,372);
console.log('PASS 372 exact stunt identities (130 jumps,40 knife flights,202 bridges) and native generated family boundary, 21 malformed rows + typed wire guards');
