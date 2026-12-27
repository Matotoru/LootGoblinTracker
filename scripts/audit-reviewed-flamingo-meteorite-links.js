'use strict';
// Recompute the reviewed identity joins from prior production catalog, precise native
// coordinates and archived factual index pairs. No nearest or ordinal lookup.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8'),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const proof=require('../server/reviewed_flamingo_meteorite_links.json');
const {scoopId}=require('../server/coordinate_feed');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const details=require('../server/collection_details.json'),precision=require('../server/place_precision.json').places.meteorites;
const prior=JSON.parse(execFileSync('git',['show',proof.source.priorCatalogCommit+':server/collection_details.json'],{cwd:root,encoding:'utf8'}));
const sg=read('vendor/save-garage/engine/collectibles2.py'),reg=new Set([...read('plugin/cpp/collectible_hashes.h').matchAll(/\{0x([0-9a-f]{8})u,/gi)].map(m=>m[1].toLowerCase()));
function joaat(seed,s){let h=seed>>>0;for(const c of Buffer.from(s.toLowerCase())){h=(h+c)>>>0;h=(h+(h<<10))>>>0;h=(h^(h>>>6))>>>0;}h=(h+(h<<3))>>>0;h=(h^(h>>>11))>>>0;h=(h+(h<<15))>>>0;return h.toString(16).padStart(8,'0');}
const suffixes=[...sg.match(/FLAMINGO_SUFFIXES\s*=\s*\(([\s\S]*?)\)\.split\(\)/)[1].matchAll(/\d{3}[a-d]/g)].map(m=>m[0]);
const flamingoFamily=new Set(suffixes.map(s=>joaat(0,'pinkflamingoslocation'+s)));
const meteorFamily=new Set(Array.from({length:303},(_,i)=>joaat(0xd693c97f,String(i+1).padStart(3,'0'))));
assert.equal(flamingoFamily.size,125);assert.equal(meteorFamily.size,303);assert.ok(meteorFamily.has('bb37d528'));
assert.match(sg,/flamingos\s+\(EXPERIMENTAL\)[^\n]*\(save time, 5\)/);
assert.match(sg,/one meteorite \(#293\) picked up[\s\S]*?\(real time, 5, 1, 0\)/);
assert.match(sg,/second\s+listing of bb37d528 stays empty/);
assert.equal(proof.source.sha256Utf8,'5f32a3f7b4ce4cc50a427700b5a449f256c448b72820791ac5db880cac6beddb');
const raw=fs.readFileSync(path.join(root,proof.source.nativeArchive));
assert.equal(sha(raw),proof.source.nativeArchiveSha256);
assert.equal(sha(JSON.stringify(precision)),proof.source.meteorPrecisionSha256);
const flamingos=JSON.parse(raw.toString('utf8'))[0].markers;
assert.equal(flamingos.length,125);assert.equal(Object.keys(precision).length,305);
for(const [cat,sz,hs] of [['flamingos',125,125],['meteorites',312,311]]){
 const tuples=proof.source.sourceTuples[cat];assert.equal(tuples.length,sz);assert.equal(new Set(tuples.map(t=>t.nativeKey)).size,sz);assert.equal(new Set(tuples.map(t=>t.hash)).size,hs);
 const group=cat==='flamingos'?'flamingos':'rocks';assert.deepEqual(new Set(tuples.map(t=>t.hash)),new Set(Object.keys(details[group].items)));
 if(cat==='flamingos')assert.deepEqual(new Set(tuples.map(t=>t.nativeKey)),new Set(flamingos.map(m=>m.key)));
}
const pins=loadOverlayPinsCatalog().filter(p=>['flamingos','meteorites'].includes(p.c)),byId=new Map(pins.map(p=>[p.id,p]));
assert.equal(pins.length,437);assert.equal(byId.size,437);
const seen=new Set(),verified=new Set(),reasons={};let f=0,m=0,c=0;
function auditRow(r){
 const p=byId.get(r.id);assert.ok(p&&p.c===r.category&&p.gh===r.hashes[0]);assert.equal(r.kind,'collection');assert.equal(r.scope,'unique');assert.equal(r.hashes.length,1);assert.equal(r.title,p.name);
 const h=p.gh,flame=p.c==='flamingos',group=flame?'flamingos':'rocks',old=prior[group].items[h],detail=details[group].items[h];
 assert.deepEqual(old.pins,detail.pins);assert.equal(old.title,detail.title);const pin=detail.pins.find(x=>x[4]===p.id);assert.ok(pin);
 assert.deepEqual([pin[1],pin[2],pin[5]],[p.wx,p.wy,p.wz]);assert.deepEqual(r.xyz,[p.wx,p.wy,p.wz]);assert.deepEqual(r.preExistingIdentity,{group,hash:h,detailPinId:pin[0],stableMapId:pin[4],image:detail.image||null});
 const tuples=proof.source.sourceTuples[p.c].filter(t=>t.hash===h), direct=tuples.find(t=>scoopId(t.nativeKey)===p.id);assert.ok(direct||tuples.length===1);const t=direct||tuples[0];assert.equal(r.nativeKey,t.nativeKey);
 const mark=flame?flamingos.find(x=>x.key===t.nativeKey):null,sourceXYZ=flame?[mark.x,mark.y,mark.z]:(direct&&precision[p.id]||null);
 assert.deepEqual(r.sourceXYZ,sourceXYZ);
 const drift=sourceXYZ?Number(Math.hypot(...sourceXYZ.map((v,i)=>v-r.xyz[i])).toFixed(5)):null;
 assert.equal(r.coordinateDriftMeters,drift);
 const family=(flame?flamingoFamily:meteorFamily).has(h);
 assert.equal(r.identityEvidence,family?(flame?'flamingo-exact-unique-family':'meteorite-game-observed-infinite-family'):'unsupported-family');
 assert.equal(r.rule,flame?'unique-collectible-exact-state-5':'infinite-collectible-exact-state-5-positive-foundCount');
 assert.equal(r.join,flame?'explicit-collection-detail-hash-pin-and-native-save-index':'exact-native-key-fnv-and-precision-save-index');
 let reason=!family?'unsupported-family':pins.filter(x=>x.c===p.c&&x.gh===h).length!==1?'duplicate-current-source':!flame&&h==='bb37d528'?'known-duplicate-infinite-record':!sourceXYZ||(!flame&&!direct)?'no-direct-source-id':drift>1?'coordinate-drift-over-1m':undefined;
 assert.equal(r.blockedReason,reason);assert.equal(r.status,reason?'candidate':'verified');
 if(!reason){assert.ok(reg.has(h));if(flame)assert.equal(flamingos.filter(x=>Math.hypot(x.x-p.wx,x.y-p.wy,x.z-p.wz)<=1).length,1);else assert.ok(direct&&sourceXYZ);}
 return reason;
}
for(const r of proof.rows){assert.ok(!seen.has(r.id));seen.add(r.id);const reason=auditRow(r);if(reason){c++;reasons[reason]=(reasons[reason]||0)+1;}else{assert.ok(!verified.has(r.hashes[0]));verified.add(r.hashes[0]);if(r.category==='flamingos')f++;else m++;}}
assert.deepEqual(seen,new Set(pins.map(p=>p.id)));assert.equal(f,125);assert.equal(m,295);assert.equal(c,17);
assert.deepEqual(reasons,{'known-duplicate-infinite-record':1,'duplicate-current-source':2,'coordinate-drift-over-1m':5,'unsupported-family':9});
assert.ok(!verified.has('bb37d528')&&!verified.has('d6e3c981'));assert.deepEqual(proof.rows.filter(r=>r.hashes[0]==='d6e3c981').map(r=>r.id).sort(),['1r96uoc','4lky88']);
const missing=[...meteorFamily].filter(h=>!pins.some(p=>p.c==='meteorites'&&p.gh===h));assert.deepEqual(missing,['bb9f12f8']);
const good=proof.rows.find(r=>r.category==='meteorites'&&r.status==='verified');
for(const mutate of [r=>r.hashes=['bb37d528'],r=>r.id='4lky88',r=>r.xyz[2]+=1,r=>r.nativeKey='meteorite_fake',r=>r.sourceXYZ[0]+=1,r=>r.rule='unique-collectible-state-5-or-7',r=>r.preExistingIdentity.detailPinId='fake']){const r=structuredClone(good);mutate(r);assert.throws(()=>auditRow(r));}
console.log('PASS: 125 flamingos, 295 meteorites verified; 17 candidates (9 unsupported, 5 drift, 2 shared hash, 1 duplicate save record); 7 malformed row controls.');
