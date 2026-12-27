'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p)),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const proof=require('../server/reviewed_watch_supplement.json');
const {scoopId}=require('../server/coordinate_feed');
const {loadOverlayPinsCatalog,joaat32Hex}=require('../server/live_action_matcher');
const raw=read(proof.source.nativeArchive);assert.equal(sha(raw),proof.source.nativeArchiveSha256);
assert.equal(proof.source.sha256Utf8,'5f32a3f7b4ce4cc50a427700b5a449f256c448b72820791ac5db880cac6beddb');
const sg=read('vendor/save-garage/engine/collectibles2.py').toString('utf8');
assert.match(sg,/WATCH_BRANDS = \(\('blancgiroux', 12\), \('crowex', 13\), \('novak', 9\)\)/);
assert.match(sg,/watches\s+\(proven[^\n]*\(save time, 5\), the shape of all four game examples/);
const family=new Map([['blancgiroux',12],['crowex',13],['novak',9]].flatMap(([brand,n])=>Array.from({length:n},(_,i)=>{const key='watch'+brand+(i+1).toString().padStart(3,'0');return [joaat32Hex(key),key]})));
assert.equal(family.size,34);
const registry=new Set([...read('plugin/cpp/collectible_hashes.h').toString('utf8').matchAll(/\{0x([0-9a-f]{8})u,/gi)].map(m=>m[1].toLowerCase()));
const index=new Map(proof.source.sourceTuples.map(t=>[t.nativeKey,t.hash]));assert.equal(index.size,33);
const archive=JSON.parse(raw).flatMap(x=>x.markers),pins=loadOverlayPinsCatalog().filter(x=>x.c==='watches');
const byId=new Map(pins.map(p=>[p.id,p]));
function audit(r){
  const p=byId.get(r.id),m=archive.find(a=>scoopId(a.key)===r.id);assert.ok(p&&m);
  assert.equal(r.kind,'collection');assert.equal(r.category,'watches');assert.equal(r.status,'verified');assert.equal(r.scope,'title');assert.equal(r.hashes.length,1);
  assert.equal(r.nativeKey,m.key);assert.equal(p.gh,r.hashes[0]);assert.equal(index.get(m.key),p.gh);
  assert.equal(r.gameKey,family.get(p.gh));assert.ok(registry.has(p.gh));assert.equal(r.title,p.name);
  assert.deepEqual(r.xyz,[p.wx,p.wy,p.wz]);assert.deepEqual(r.sourceXYZ,[m.x,m.y,m.z]);
  const d=Number(Math.hypot(m.x-p.wx,m.y-p.wy,m.z-p.wz).toFixed(5));assert.equal(d,r.coordinateDriftMeters);assert.ok(d<=1);
  assert.equal(r.rule,'unique-collectible-exact-state-5');assert.equal(r.join,'exact-native-key-fnv-and-watch-save-index');
}
for(const r of proof.rows)audit(r);
assert.deepEqual(proof.rows.map(r=>r.id).sort(),['1gyxzld','c0lnhc','h0tzec']);
assert.equal(new Set(proof.rows.map(r=>r.hashes[0])).size,3);
const activeIds=new Set(proof.rows.map(r=>r.id));
const prior=new Set(require('../server/reviewed_completion_links.json').rows.filter(r=>r.category==='watches'&&!activeIds.has(r.id)).map(r=>r.id));
const checked=pins.filter(p=>!prior.has(p.id));
assert.equal(checked.length,27);
const expected=[];
for(const p of checked){const m=archive.find(a=>scoopId(a.key)===p.id),h=m&&index.get(m.key),xyz=m?[m.x,m.y,m.z]:null,d=xyz?Number(Math.hypot(...xyz.map((v,i)=>v-[p.wx,p.wy,p.wz][i])).toFixed(5)):null;
 if(m&&h===p.gh&&family.has(h)&&d<=1)assert.ok(activeIds.has(p.id));else expected.push({id:p.id,gh:p.gh,nativeKey:m?.key||null,indexHash:h||null,sourceXYZ:xyz,coordinateDriftMeters:d,reason:!m?'no-native-key':!h?'source-index-missing':h!==p.gh?'hash-conflict':!family.has(h)?'not-watch-family':'coordinate-drift-over-1m'});
}
assert.deepEqual(proof.excluded,expected);assert.equal(expected.length,24);
const aliasPins=pins.filter(p=>p.gh==='567a773d'&&!activeIds.has(p.id));assert.equal(aliasPins.length,7);
assert.equal(index.get('watch_ark_royal_ashore_silver_beach'),undefined);
const good=proof.rows[0];for(const change of [r=>r.nativeKey='watch_ark_royal_ashore_silver_beach',r=>r.id='1r889xc',r=>r.hashes=['ffffffff'],r=>r.xyz[0]++,r=>r.sourceXYZ[0]++,r=>r.gameKey='watchcrowex010',r=>r.rule='count-only']){const r=structuredClone(good);change(r);assert.throws(()=>audit(r));}
console.log('PASS three exact watch source identity supplements; 24 checked exclusions, seven unverified Ashore aliases remain manual, seven malformed row controls.');
