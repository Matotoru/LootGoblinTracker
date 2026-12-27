'use strict';
// Verify source-based route identity against local native metadata and stable
// pin IDs. No game/player saves/network.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {joaat32Hex:j,loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const root=path.resolve(__dirname,'..');
const data=require('../logs/working/drone-route-evidence-supplement.json');
const existing=require('../server/reviewed_completion_links.json').rows.filter(r=>r.kind==='drone');
const markerFile=path.resolve(root,data.source.markersPath);
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(markerFile)).digest('hex'),data.source.markersSha256);
const venues=JSON.parse(fs.readFileSync(markerFile,'utf8')).find(g=>g.key==='top_fun_drones').markers;
const pins=loadOverlayPinsCatalog().filter(p=>p.c==='drone-races');
const title=p=>p.name.replace(/^Top Fun Drones - /i,'');
const aliases=Object.freeze({'Ivory Tower':'Ivory Towers'});
const normalize=s=>s?.replaceAll('\u2019',"'").toLowerCase();
const physicalName=s=>normalize(aliases[s]||s);
assert.equal(venues.length,14);
assert.equal(pins.length,42);
const proposal=new Map(data.rows.map(row=>[row.id,row]));
const old=new Map(existing.map(row=>[row.id,row]));
assert.equal(proposal.size,8);
assert.equal(Object.keys(data.observed).length,14);
assert.equal(Object.keys(data.sourceIndexRows).length,14);
const assignedPins=new Set(),assignedKeys=new Set(),assignedFlags=new Set(),mismatches=[];
const round=v=>Math.round(v*1000)/1000;
const matches=[];
for(const v of venues){
  const observed=data.observed[v.key],index=data.sourceIndexRows[v.key];
  assert.equal(observed.length,3); assert.equal(index.length,3);
  assert.equal(new Set(observed.map(c=>c[1])).size,3);
  const missions=v.checklist.find(g=>g.kind==='missions').items;
  const par=v.checklist.find(g=>g.kind==='challenges').items;
  assert.equal(missions.length,3); assert.equal(par.length,3);
  assert.equal(new Set(par.map(c=>c.parTimeMs)).size,3);
  const owner=j(v.key.replace('top_fun_','').replaceAll('_',''));
  for(const [observedTitle,parTimeMs] of observed){
    // Not by position/ordinal: exact unique par within explicit named venue.
    // Coordinates corroborate the independently identified venue.
    const pars=par.filter(c=>c.parTimeMs===parTimeMs);
    assert.equal(pars.length,1,v.key+' par ambiguity '+parTimeMs);
    const c=pars[0],missionKey=c.key.replace('drone_par_','native_race_');
    const mission=missions.filter(m=>m.key===missionKey);
    assert.equal(mission.length,1);
    assert.equal(mission[0].level,c.level);
    assert.ok(v.missionKeys.includes(missionKey));
    const qualifier=j(['routea','routeb','routec'][c.level-1]);
    const src=index.filter(x=>x.nativeKey===missionKey&&x.parKey===c.key);
    assert.equal(src.length,1);
    assert.equal(src[0].ownerHash,owner);
    assert.equal(src[0].qualHash,qualifier);
    if(normalize(src[0].localeTitle)!==normalize(observedTitle))mismatches.push(missionKey);
    const oldMatch=[...old.values()].filter(r=>r.venueKey===v.key&&physicalName(r.routeTitle)===normalize(observedTitle));
    const newMatch=[...proposal.values()].filter(r=>r.venueKey===v.key&&normalize(r.observedTitle)===normalize(observedTitle));
    const row=newMatch.length===1?newMatch[0]:oldMatch[0];
    assert.ok(row,'No exact reviewed venue/title '+v.key+':'+observedTitle);
    assert.equal(row.nativeKey,missionKey);
    assert.equal(row.ownerHash,owner);
    assert.deepEqual(row.hashes,[qualifier]);
    assert.equal(row.rule,'owner-and-route-completionstate-exactly-1-or-3');
    assert.equal(row.status,'verified');
    const p=pins.find(p=>p.id===row.id);
    assert.ok(p);
    assert.equal(physicalName(title(p)),normalize(observedTitle));
    assert.equal(title(p),row.routeTitle);
    assert.deepEqual(row.xyz,[p.wx,p.wy,p.wz]);
    assert.deepEqual(row.venueXYZ,[v.x,v.y,v.z].map(round));
    const ranked=venues.map(t=>({name:t.key,d:Math.hypot(p.wx-t.x,p.wy-t.y)})).sort((a,b)=>a.d-b.d);
    assert.equal(ranked[0].name,v.key);
    assert.ok(ranked[0].d<=21&&ranked[1].d>1000);
    if(newMatch.length){
      assert.equal(newMatch.length,1);
      assert.equal(row.parTimeMs,parTimeMs);
      assert.equal(row.level,c.level);
      assert.equal(row.sourceTitle,src[0].localeTitle);
      assert.equal(row.parKey,c.key);
      assert.equal(row.join,'venue-native-mission-and-unique-exact-par-time-gameplay');
      assert.ok(row.primaryEvidence.includes(data.source.gameplay));
      assert.ok(row.corroboratingEvidence.includes('https://gtaafterdark.com/guides/'+row.id+'/'));
    }
    assert.ok(!assignedPins.has(row.id));assignedPins.add(row.id);
    assert.ok(!assignedKeys.has(row.nativeKey));assignedKeys.add(row.nativeKey);
    assert.ok(!assignedFlags.has(owner+':'+qualifier));assignedFlags.add(owner+':'+qualifier);
    matches.push({id:row.id,venue:v.key,qualifier,title:row.routeTitle,parTimeMs});
  }
}
assert.equal(matches.length,42);assert.equal(assignedPins.size,42);
assert.equal(assignedKeys.size,42);assert.equal(assignedFlags.size,42);
assert.deepEqual(mismatches.sort(),['native_race_3450884604','native_race_1268692826','native_race_1106040','native_race_3847448299','native_race_684009249','native_race_3981685045'].sort());
const corrections=data.rows.filter(r=>r.previousMapping);
assert.deepEqual(corrections.map(r=>r.id).sort(),['drone-race-007','drone-race-009']);
assert.ok(corrections.every(r=>r.previousMapping.nativeKey!==r.nativeKey&&r.previousMapping.hashes[0]!==r.hashes[0]));
const watson=data.rows.find(r=>r.id==='drone-race-039');
assert.equal(watson.hashes[0],'1f0298ab');assert.equal(watson.parTimeMs,87000);
assert.equal(watson.nativeKey,'native_race_2016992935');assert.equal(watson.menuEvidence.length,2);
assert.equal(data.rows.find(r=>r.id==='drone-race-037').parTimeMs,77000);
console.log('PASS: 42/42 unique exact course+venue par pairs, native mission/title/owner/qualifier, six locale errors, six additional rows and two replacement mappings.');
