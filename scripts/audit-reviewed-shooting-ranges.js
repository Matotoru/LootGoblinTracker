'use strict';
// Independently trace course pins and owner/qualifier pairs to existing game data.
// No game, player saves, remote code or generated map changes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {scoopId} = require('../server/coordinate_feed');
const {loadOverlayPinsCatalog, joaat32Hex} = require('../server/live_action_matcher');
const root=path.resolve(__dirname,'..');
const data=require('../server/reviewed_shooting_range_links.json');
const src=data.sources;
const sourcePath=p=>path.join(root,p);
const digest=p=>createHash('sha256').update(fs.readFileSync(sourcePath(p))).digest('hex');
assert.equal(digest(src.activities.path),src.activities.sha256);
assert.equal(digest(src.markers.path),src.markers.sha256);
assert.equal(data.version,1);
assert.equal(data.stat.base,'88b7a27f');
assert.equal(data.stat.base,joaat32Hex('highestmedal'));
assert.equal(data.stat.scalarType,'u8');
assert.deepEqual(data.stat.acceptedValues,[2,3,4]);
assert.equal(data.stat.requireAll,true);
assert.equal(data.stat.requireSameSlot,true);

// Independently parse Save Garage's source RANGES tuples and RANGE_LABELS map.
// These are published exact owner names, accepted tier sets, plus a verified
// write/read description of game-written rows for the 42 courses.
const py=fs.readFileSync(sourcePath(src.activities.path),'utf8');
const rangeBlock=py.slice(py.indexOf('RANGES = ('),py.indexOf('\nVENUES ='));
const expected=new Map();
for(const m of rangeBlock.matchAll(/\('(griffin|rodgers)', '([a-z0-9]+)', (RANGE_TIERS|\([^)]*\))\)/g)){
  const tiers=m[3]==='RANGE_TIERS'?['beginner','intermediate','advanced','master']:[...m[3].matchAll(/'([a-z]+)'/g)].map(t=>t[1]);
  const owner=m[1]+m[2]+'range';
  expected.set(owner,{range:m[2],tiers});
}
assert.equal(expected.size,12);
assert.equal([...expected.values()].reduce((s,v)=>s+v.tiers.length,0),42);
const labels=Object.fromEntries([...py.slice(py.indexOf('RANGE_LABELS = {'),py.indexOf('\nMEDAL_BASES =')).matchAll(/'([a-z0-9]+)': '([^']+)'/g)].map(m=>[m[1],m[2]]));
assert.equal(Object.keys(labels).length,12);
assert.equal(labels.undead,'Zombie Range');
const tsv=key=>new Map(fs.readFileSync(sourcePath(src.hashDatabase.path+'/'+key+'.tsv'),'utf8').trimEnd().split(/\r?\n/).slice(1).map(l=>l.split('\t')).map(r=>[r[0],r]));
const bases=tsv('stat_bases'),owners=tsv('stat_owners'),qualifiers=tsv('stat_qualifiers');
assert.equal(bases.get(data.stat.base)?.[1],'highestmedal');
assert.equal(bases.get(data.stat.base)?.[6],'u8');
const pins=loadOverlayPinsCatalog().filter(p=>p.c==='shooting-ranges');
const pinIds=new Map(pins.map(p=>[p.id,p]));
assert.equal(pinIds.size,15);
const markers=JSON.parse(fs.readFileSync(sourcePath(src.markers.path),'utf8')).find(g=>g.key==='native_region_shooting_ranges').markers;
assert.equal(markers.length,13);
const byKey=new Map(markers.map(m=>[m.key,m]));
const ids=new Set(), nativeKeys=new Set(), seenOwners=new Set(), stats=new Set();
for(const row of data.rows){
  assert.equal(row.status,'verified');
  assert.equal(row.kind,'shootingRange');
  assert.equal(row.category,'shooting-ranges');
  assert.equal(row.rule,'owner-and-all-tiers-highestmedal-2-3-4-only');
  assert.ok(!ids.has(row.id)); ids.add(row.id);
  assert.ok(!nativeKeys.has(row.nativeKey)); nativeKeys.add(row.nativeKey);
  assert.ok(!seenOwners.has(row.owner)); seenOwners.add(row.owner);
  const pin=pinIds.get(row.id), marker=byKey.get(row.nativeKey), exp=expected.get(row.owner);
  assert.ok(pin && marker && exp);
  assert.equal(scoopId(marker.key),row.id);
  assert.equal(pin.name,labels[exp.range]);
  assert.equal(row.title,pin.name);
  assert.deepEqual(row.xyz,[pin.wx,pin.wy,pin.wz]);
  assert.ok([marker.x,marker.y,marker.z].every((v,i)=>Math.abs(v-row.xyz[i])<0.001));
  assert.deepEqual(row.tiers,exp.tiers);
  assert.deepEqual(marker.checklist.flatMap(g=>g.items.map(i=>i.labelI18nKey)),row.tiers.map(t=>'ui.shooting_range.'+t));
  assert.equal(row.ownerHash,joaat32Hex(row.owner));
  assert.equal(owners.get(row.ownerHash)?.[1],row.owner);
  assert.deepEqual(row.hashes,row.tiers.map(joaat32Hex));
  for(let i=0;i<row.hashes.length;i++){
    const h=row.hashes[i],identity=row.ownerHash+':'+h;
    assert.equal(qualifiers.get(h)?.[1],row.tiers[i]);
    assert.ok(!stats.has(identity)); stats.add(identity);
  }
}
assert.equal(ids.size,12);
assert.equal(seenOwners.size,12);
assert.equal(stats.size,42);
const excluded=pins.filter(p=>!ids.has(p.id)).map(p=>p.id).sort();
assert.deepEqual(excluded,data.manualOnly.map(r=>r.id).sort());
assert.deepEqual(excluded,['1jwiicp','1xvx5md','69ke0y']);
assert.ok(!markers.find(m=>scoopId(m.key)==='69ke0y').checklist);

// Test all independent observed rows and nearby lookalikes against the proposed
// completion rule. This is a specification fixture, not the product parser.
function complete(row,observations){
  const slot=observations[0]?.slot;
  if(slot===undefined||!observations.every(o=>o.slot===slot))return undefined;
  const values=row.hashes.map(h=>{
    const matches=observations.filter(o=>o.base===data.stat.base&&o.owner===row.ownerHash&&o.qualifier===h);
    if(matches.length!==1||matches[0].type!=='u8'||![0,1,2,3,4].includes(matches[0].value))return undefined;
    return matches[0].value;
  });
  if(values.includes(undefined))return undefined;
  return values.every(v=>data.stat.acceptedValues.includes(v));
}
let checks=0;
const check=(actual,expected)=>{assert.equal(actual,expected);checks++;};
for(const r of data.rows){
  const obs=r.hashes.map(h=>({base:data.stat.base,owner:r.ownerHash,qualifier:h,type:'u8',value:2,slot:'A'}));
  for(const medal of [2,3,4])check(complete(r,obs.map(o=>({...o,value:medal}))),true);
  for(let i=0;i<obs.length;i++){
    const replace=extra=>obs.map((o,j)=>j===i?{...o,...extra}:o);
    for(const value of [0,1])check(complete(r,replace({value})),false);
    for(const value of [5,255,-1,2.1,'2',true])check(complete(r,replace({value})),undefined);
    for(const type of ['bool','u32','float','int32'])check(complete(r,replace({type})),undefined);
    check(complete(r,replace({owner:'00000000'})),undefined);
    check(complete(r,replace({qualifier:'00000000'})),undefined);
    check(complete(r,replace({base:'00000000'})),undefined);
    check(complete(r,replace({slot:'B'})),undefined);
    check(complete(r,obs.filter((_,j)=>j!==i)),undefined);
    check(complete(r,[...obs,{...obs[i]}]),undefined);
    check(complete(r,[...obs,{...obs[i],value:0}]),undefined);
  }
}
console.log('PASS: 12 exact shooting-range pins, 42 unique owner/tier highestmedal flags; three manual-only; '+checks+' completion-rule specification checks.');
