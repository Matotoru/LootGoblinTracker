'use strict';
// Independent, offline proof audit. Source tuples are factual exact native-key -> save hash
// pairs, not guessed ordinal/nearest matches; copied once from the public index with a digest.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync}=require('node:child_process');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const proof=require('../server/reviewed_kenton_links.json');
const details=require('../server/collection_details.json').kenton.items;
const historical=new Set(require('../server/unnamed_collectibles.json'));
const repo=path.resolve(__dirname,'..');
const read=relative=>fs.readFileSync(path.join(repo,relative),'utf8');
const familyText=read('vendor/save-garage/engine/collectibles2.py');
const familyMatch=familyText.match(/KENTON_TREASURES\s*=\s*\(([\s\S]*?)\)/);
assert.ok(familyMatch);
const family=new Set([...familyMatch[1].matchAll(/0x([0-9a-f]{8})/gi)].map(m=>m[1].toLowerCase()));
const registryText=read('plugin/cpp/collectible_hashes.h');
const registry=new Set([...registryText.matchAll(/\{0x([0-9a-f]{8})u,/gi)].map(m=>m[1].toLowerCase()));
assert.equal(family.size,30);assert.ok(/DONE\s*=\s*5\b/.test(familyText));assert.ok(/RETURNED\s*=\s*7\b/.test(familyText));
assert.equal(proof.source.sha256Utf8,'5f32a3f7b4ce4cc50a427700b5a449f256c448b72820791ac5db880cac6beddb');
const raw=fs.readFileSync(path.join(repo,proof.source.nativeArchive));
assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),proof.source.nativeArchiveSha256);
const native=JSON.parse(raw.toString('utf8'))[0].markers;
assert.equal(native.length,42);assert.equal(new Set(native.map(m=>m.key)).size,42);
const index=new Map(proof.source.sourceTuples.map(v=>[v.nativeKey,v.hash]));
assert.equal(index.size,42);assert.equal(proof.source.sourceTuples.length,42);assert.deepEqual(new Set(index.keys()),new Set(native.map(m=>m.key)));
const prior=JSON.parse(execFileSync('git',['show',`${proof.source.priorCatalogCommit}:server/collection_details.json`],{cwd:repo,encoding:'utf8'})).kenton.items;
assert.deepEqual(prior,details,'pre-existing hash→stable pin catalog identity drift');
const pins=loadOverlayPinsCatalog().filter(p=>p.c==='kenton');
assert.equal(pins.length,41);assert.equal(new Set(pins.map(p=>p.id)).size,41);assert.equal(new Set(pins.map(p=>p.gh)).size,41);
assert.deepEqual(new Set(Object.keys(details)),new Set(index.values()));
const byId=new Map(pins.map(p=>[p.id,p]));const seenIds=new Set(),seenHashes=new Set();let verified=0,candidate=0,known=0,unknown=0;
function auditRow(r){
  assert.equal(r.kind,'collection');assert.equal(r.category,'kenton');assert.equal(r.rule,'unique-collectible-state-5-or-7');assert.equal(r.scope,'unique');assert.equal(r.join,'explicit-collection-detail-hash-pin-and-native-save-index');assert.equal(r.hashes.length,1);
  const h=r.hashes[0],p=byId.get(r.id);assert.ok(/^[0-9a-f]{8}$/.test(h)&&registry.has(h));assert.ok(p&&p.gh===h);
  assert.equal(r.title,p.name);assert.deepEqual(r.xyz,[p.wx,p.wy,p.wz]);
  // The actual production pin derives from an exact lookup by hash, not a spatial join.
  const detail=details[h];assert.equal(detail.pins.length,1);const [detailPinId,wx,wy,,stableMapId,wz]=detail.pins[0];
  assert.deepEqual(r.preExistingIdentity,{group:'kenton',hash:h,detailPinId,stableMapId,image:detail.image||null});assert.equal(stableMapId,r.id);assert.deepEqual([wx,wy,wz],r.xyz);assert.equal(detail.title,r.title);
  const direct=native.filter(m=>index.get(m.key)===h);
  assert.ok(direct.length>=1&&direct.length<=2);
  const aliases=direct.map(m=>({nativeKey:m.key,xyz:[m.x,m.y,m.z],distanceMeters:Number(Math.hypot(m.x-wx,m.y-wy,m.z-wz).toFixed(5))}));
  assert.deepEqual(r.sourceAliases,aliases);assert.ok(direct.some(m=>m.key===r.nativeKey));
  const closest=aliases.slice().sort((a,b)=>a.distanceMeters-b.distanceMeters)[0];assert.equal(r.nativeKey,closest.nativeKey);assert.equal(r.coordinateDriftMeters,closest.distanceMeters);
  const matched=family.has(h);assert.notEqual(matched,historical.has(h));assert.equal(r.identityEvidence,matched?'kenton-game-observed-family':'historical-unique-collectible-registry');
  assert.equal(r.status,aliases.filter(m=>m.distanceMeters<=1).length===1?'verified':'candidate');
  if(r.status==='verified'){assert.equal(native.filter(m=>Math.hypot(m.x-wx,m.y-wy,m.z-wz)<=1).length,1);assert.equal(r.blockedReason,undefined);}
  else assert.ok(r.blockedReason&&r.coordinateDriftMeters>1);
  return matched;
}
for(const r of proof.rows){assert.ok(!seenIds.has(r.id));seenIds.add(r.id);assert.ok(!seenHashes.has(r.hashes[0]));seenHashes.add(r.hashes[0]);const fromFamily=auditRow(r);if(fromFamily)known++;else unknown++;if(r.status==='verified')verified++;else candidate++;}
assert.deepEqual(seenHashes,new Set(pins.map(p=>p.gh)));assert.deepEqual(seenIds,new Set(pins.map(p=>p.id)));
assert.equal(known,30);assert.equal(unknown,11);assert.equal(verified,38);assert.equal(candidate,3);
assert.deepEqual(proof.rows.filter(r=>r.status==='candidate').map(r=>r.id).sort(),['story-74265e93-0','story-cb19ec97-0','treasure-028']);
const bracelet=proof.rows.find(r=>r.hashes[0]==='7be487ae');assert.equal(bracelet.sourceAliases.length,2);assert.equal(bracelet.id,'treasure-011');assert.equal(bracelet.sourceAliases.filter(a=>a.distanceMeters<=1).length,1);
// Corrupt same-looking rows must not pass even if close to a real pin.
const first=proof.rows.find(r=>r.status==='verified');for(const mutate of [r=>r.hashes=['ffffffff'],r=>r.id='story-74265e93-0',r=>r.xyz[2]+=1,r=>r.nativeKey='kenton_relic_gold_fish',r=>r.sourceAliases[0].distanceMeters=0.1,r=>r.preExistingIdentity.detailPinId='fake']){const r=structuredClone(first);mutate(r);assert.throws(()=>auditRow(r));}
console.log(`PASS: ${verified} exact reviewed Kenton pin identities; ${candidate} drift candidates; ${known} direct Kenton family + ${unknown} historical UniqueCollectibles keys; ${index.size} native aliases/41 distinct hashes; 6 malformed row controls.`);
