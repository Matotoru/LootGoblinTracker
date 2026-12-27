'use strict';
// Independently check exact map/native-key/card variant identity, with source digest.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p)),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const proof=require('../server/reviewed_card_links.json');
const {scoopId}=require('../server/coordinate_feed');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const raw=read(proof.source.nativeArchive), cardRaw=read('vendor/save-garage/engine/carddata.py');
assert.equal(sha(raw),proof.source.nativeArchiveSha256);
assert.equal(sha(cardRaw),proof.source.independentCardDataSha256);
assert.equal(proof.source.sha256Utf8,'5f32a3f7b4ce4cc50a427700b5a449f256c448b72820791ac5db880cac6beddb');
const family=new Map([...cardRaw.toString('utf8').matchAll(/\(0x([0-9a-f]{8}), 0x([0-9a-f]{8}), '([^']+)', '([^']+)',/g)].map(m=>[m[1],{itemHash:m[2],team:m[3],player:m[4]}]));
assert.equal(family.size,480);assert.equal(new Set([...family.values()].map(x=>x.itemHash)).size,480);
const sg=read('vendor/save-garage/engine/collectibles2.py').toString('utf8');
assert.match(sg,/InfiniteCollectibles 0xa474d047:[\s\S]*?foundCounts 0x69e24cfe \+ turnedInCounts 0x9607f9af/);
assert.match(sg,/four pairs game-written pickups show[\s\S]*?dacfae14 -> aed8c9f4/);
assert.match(sg,/A sold card is \(7, 1, 1\)[\s\S]*?\(7, 2, 1\)/);
assert.match(sg,/Which cards complete a set isn't settled/);
const archive=JSON.parse(raw).flatMap(g=>g.markers.map(m=>({...m,sourceGroup:g.key}))),index=proof.source.sourceTuples;
assert.equal(index.length,482);assert.equal(archive.length,482);assert.equal(new Set(index.map(r=>r.nativeKey)).size,482);
assert.deepEqual(new Set(index.map(t=>t.hash)),new Set(family.keys()));
const groupTeams={jack_of_hearts:'joh',nine1nine:'n1n'};
for(const t of index)assert.equal(family.get(t.hash).team,groupTeams[t.sourceGroup.replace('native_cards_','')]||t.sourceGroup.replace('native_cards_',''));
const pins=loadOverlayPinsCatalog().filter(x=>x.c.startsWith('cardset:')),byId=new Map(pins.map(p=>[p.id,p]));
const registry=new Set([...read('plugin/cpp/collectible_hashes.h').toString('utf8').matchAll(/\{0x([0-9a-f]{8})u,/gi)].map(m=>m[1].toLowerCase()));
assert.equal(pins.length,483);assert.equal(byId.size,483);
function auditRow(r){
 const p=byId.get(r.id);assert.ok(p&&p.c===r.category&&p.gh===r.hashes[0]);assert.equal(r.kind,'collection');assert.equal(r.scope,'title');assert.equal(r.title,p.name);assert.equal(r.hashes.length,1);assert.deepEqual(r.xyz,[p.wx,p.wy,p.wz]);
 assert.ok(registry.has(p.gh));assert.deepEqual(r.cardVariant,family.get(p.gh));assert.equal(r.rule,'infinite-card-state-5-or-7-positive-foundCount-valid-turnedInCount');assert.equal(r.join,'exact-native-key-fnv-and-card-save-index');
 const t=index.find(x=>scoopId(x.nativeKey)===r.id);
 if(!t){assert.equal(r.id,'collectible-card-023');assert.equal(r.status,'candidate');assert.equal(r.blockedReason,'legacy-duplicate-without-exact-native-id');assert.equal(r.nativeKey,null);assert.equal(r.sourceXYZ,null);return;}
 assert.equal(r.status,'verified');assert.equal(r.nativeKey,t.nativeKey);assert.equal(r.sourceGroup,t.sourceGroup);assert.equal(p.gh,t.hash);assert.equal(r.blockedReason,undefined);
 const a=archive.find(a=>a.key===t.nativeKey&&a.sourceGroup===t.sourceGroup);assert.ok(a);
 assert.deepEqual(r.sourceXYZ,[a.x,a.y,a.z]);const drift=Number(Math.hypot(a.x-p.wx,a.y-p.wy,a.z-p.wz).toFixed(5));assert.equal(r.coordinateDriftMeters,drift);assert.ok(drift<=1);
}
const ids=new Set(),variants=new Map();let verified=0;
for(const r of proof.rows){assert.ok(!ids.has(r.id));ids.add(r.id);auditRow(r);if(r.status==='verified'){verified++;const a=variants.get(r.hashes[0])||[];a.push(r.id);variants.set(r.hashes[0],a);}}
assert.deepEqual(ids,new Set(byId.keys()));assert.equal(verified,482);assert.equal(variants.size,480);
assert.deepEqual([...variants].filter(([h,a])=>a.length>1).map(([h,a])=>[h,a.sort()]).sort(),[['9da2089c',['18k5xkq','8m7yrn']],['e1e95d20',['1vqccfl','6ey59a']]]);
assert.deepEqual(variants.get('1ef84be7'),['1y5jiqk']);
const good=proof.rows.find(r=>r.status==='verified');
for(const change of [r=>r.nativeKey='bad_key',r=>r.cardVariant.itemHash='ffffffff',r=>r.hashes=['1ef84be7'],r=>r.xyz[0]++,r=>r.sourceXYZ[0]++,r=>r.rule='count-only',r=>r.scope='unique']){const r=structuredClone(good);change(r);assert.throws(()=>auditRow(r));}
console.log('PASS: 482 exact card pin identities / 480 distinct variants; two explicit alternative-location pairs; 1 manual legacy duplicate; 7 malformed row controls.');
