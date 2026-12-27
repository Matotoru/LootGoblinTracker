'use strict';
// Exact current catalog join; only explicit narrative-approved alternative starts.
const assert=require('node:assert/strict');
const data=require('../server/reviewed_encounter_groups.json');
const extras=require('../vendor/gta6-weapons-data/extra_pois.json');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const current=loadOverlayPinsCatalog().filter(p=>p.c==='encounters');
const currentById=new Map(current.map(p=>[p.id,p]));
assert.equal(currentById.size,current.length);
assert.equal(current.length,1219);
assert.equal(data.version,1);
assert.ok(Array.isArray(data.groups));
const seen=new Set(),groups=new Set();
for(const g of data.groups){
  assert.ok(!groups.has(g.id));groups.add(g.id);
  assert.equal(g.repeatable,false);
  assert.ok(g.proof?.sources?.length>=2);
  assert.equal(g.statusEvidence.kind,'strict-save-only');
  for(const p of g.pins){
    assert.ok(!seen.has(p.id));seen.add(p.id);
    const c=currentById.get(p.id);
    assert.ok(c,`Missing encounter ${p.id}`);
    assert.equal(c.c,'encounters');
    assert.equal(c.gh,''); // not a fabricated collectible/game hash
    assert.equal(c.name,p.name);
    assert.deepEqual([c.wx,c.wy,c.wz],p.xyz);
    const raw=extras.filter(x=>x.id===p.id);
    assert.equal(raw.length,1);
    assert.equal(raw[0].subcat,'encounters');
    assert.equal(raw[0].name,p.name);
    assert.equal(raw[0].desc,g.proof.rawDescriptions[p.id]);
    assert.deepEqual([raw[0].wx,raw[0].wy],p.xyz.slice(0,2));
    assert.equal(raw[0].replacesPlaces,true);
  }
  for(const p of g.proof.excluded)assert.ok(!g.pins.some(q=>q.id===p.id),`Excluded location ${p.id}`);
}
const expected=['random-event-065','random-event-336','random-event-357','random-event-360'];
const paws=data.groups.find(g=>g.id==='no-paws-clause');
assert.ok(paws);
assert.deepEqual(paws.pins.map(p=>p.id),expected);
assert.equal(paws.statusEvidence.completed.contentTagsRequired[0],'0308b043');
assert.deepEqual(paws.statusEvidence.completed.flowDoneRequired,['7393ef18','d263d73e']);
assert.deepEqual(paws.statusEvidence.completed.flowDoneForbidden,['ed699cde','5b2a230b']);
const foxCandidates=extras.filter(p=>p.subcat==='encounters'&&/\bfox\b|furr|furvert|no paws/i.test(p.name+' '+p.desc)).map(p=>p.id);
assert.deepEqual(foxCandidates.sort(),[...expected,'random-event-337','random-event-1119'].sort());
assert.ok(!seen.has('easter-egg-094'));
console.log(`Reviewed ${groups.size} nonrepeatable logical group(s), ${seen.size}/${current.length} explicit alternative starts; excluded hideouts and unrelated encounters.`);
