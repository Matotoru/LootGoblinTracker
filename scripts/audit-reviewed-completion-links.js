'use strict';
// Offline identity audit. No external code/network or player saves are loaded.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {scoopId} = require('../server/coordinate_feed');
const {loadOverlayPinsCatalog, joaat32Hex} = require('../server/live_action_matcher');
const data = require('../server/reviewed_completion_links.json');
const precision = require('../server/place_precision.json');
const places = require('../vendor/save-garage/ui/map/places.json').pts;
const oldHashes = require('../server/unnamed_collectibles.json');
const root = path.resolve(__dirname, '..');
const readPythonFamily = (file, name) => {
  const text = fs.readFileSync(path.join(root, 'vendor/save-garage/engine', file), 'utf8');
  const group = text.match(new RegExp(`${name}\\s*=\\s*\\(([\\s\\S]*?)\\)`));
  assert.ok(group, `Missing independent ${name} family`);
  return new Set([...group[1].matchAll(/0x([0-9a-f]{8})/gi)].map(m=>m[1].toLowerCase()));
};
const stuntRows=require('../server/reviewed_stunt_links.json').rows;
const families = {
  stunt:new Set([...readPythonFamily('completiondata.py','BASE_JUMPS'),...stuntRows.flatMap(r=>r.hashes)]),
  hoop:new Set(Array.from({length:100},(_,n)=>joaat32Hex('basketballhoop'+n))),
  meditation:readPythonFamily('activities.py','SPOTS'),
  street:new Set(Array.from({length:112},(_,n)=>joaat32Hex('streetartaholtrashloc'+String(n+1).padStart(3,'0')))),
  books:new Set(Array.from({length:7},(_,n)=>joaat32Hex('collectiblelibrarybook'+String(n+1).padStart(3,'0')))),
  raceTrial:new Set(['5f1c728d','751cc590','83bc934e','9caae678','5d16f293',...['gellhornracewayambienttimetrial','gellhornracewaydragstrip','mountkalagadownhillmtb','hamletbackyardbmx','mudclubairtime','mudclubhillclimb','mudclubswamprun','mudclubdragstrip'].map(joaat32Hex)]),
};
assert.equal(data.version,1);
assert.match(data.source.sha256Utf8,/^[0-9a-f]{64}$/);
const pins=loadOverlayPinsCatalog();
const pinById=new Map(pins.map(p=>[p.id,p]));
assert.equal(pinById.size,pins.length);
const seenIds=new Set(), seenKeys=new Set(), counts={};
const droneVenues=require('../dist/qa162/coords/native-races.json').find(g=>g.key==='top_fun_drones').markers;
const droneProof=new Map(require('../logs/working/drone-route-identity-input.json').map(r=>[r.id,r]));
const droneSupplement=new Map(require('../server/reviewed_drone_route_supplement.json').rows.map(r=>[r.id,r]));
const kentonSupplement=new Map(require('../server/reviewed_kenton_links.json').rows.map(r=>[r.id,r]));
require('./audit-reviewed-kenton-links');
const flamingoMeteoriteProof=new Map(require('../server/reviewed_flamingo_meteorite_links.json').rows.map(r=>[r.id,r]));
require('./audit-reviewed-flamingo-meteorite-links');
const cardProof=new Map(require('../server/reviewed_card_links.json').rows.map(r=>[r.id,r]));
require('./audit-reviewed-card-links');
const bottleProof=new Map(require('../server/reviewed_bottle_links.json').rows.map(r=>[r.id,r]));
require('./audit-reviewed-bottle-links');
const stuntProof=new Map(stuntRows.map(r=>[r.id,r]));
require('./audit-reviewed-stunt-links');
const watchSupplement=new Map(require('../server/reviewed_watch_supplement.json').rows.map(r=>[r.id,r]));
require('./audit-reviewed-watch-supplement');
assert.deepEqual(require('../server/reviewed_drone_route_supplement.json'),require('../logs/working/drone-route-evidence-supplement.json'));
require('./audit-drone-route-evidence-supplement');
const groupRows=(kind,category)=>data.rows.filter(r=>r.kind===kind&&(!category||r.category===category));
for(const r of data.rows){
  assert.ok(!seenIds.has(r.id),`Duplicate pin ${r.id}`); seenIds.add(r.id);
  if(r.nativeKey!==null){assert.ok(!seenKeys.has(r.nativeKey),`Duplicate source key ${r.nativeKey}`);seenKeys.add(r.nativeKey);}
  assert.ok(['verified','candidate','conflict'].includes(r.status));
  assert.ok(r.hashes.length&&new Set(r.hashes).size===r.hashes.length&&r.hashes.every(h=>/^[0-9a-f]{8}$/.test(h)));
  const pin = pinById.get(r.id);
  assert.ok(pin && pin.c===r.category,`No matching pin/category ${r.id}`);
  assert.deepEqual([pin.wx,pin.wy,pin.wz],r.xyz,`Changed coordinates ${r.id}`);
  if(r.kind==='drone'){
    // Route pins represent a course attached to a shared venue, not the venue marker itself.
    // This special join requires explicit mission key, unique local title and exact owner/route, never nearest alone.
    if(droneSupplement.has(r.id)){
      assert.deepEqual(r,droneSupplement.get(r.id)); // independent supplement audit verified venue & unique par evidence
    }else{
    const proof=droneProof.get(r.id);
    assert.ok(proof,`No independent drone proof ${r.id}`);
    for(const k of ['ownerHash','nativeKey','venueKey','routeTitle','xyz','venueXYZ'])assert.deepEqual(r[k],proof[k]);
    assert.equal(r.hashes[0],proof.qualHash);
    assert.equal(r.join,'unique-route-title-and-native-venue-mission-key');
    assert.equal(r.rule,'owner-and-route-completionstate-exactly-1-or-3');
    assert.equal(r.ownerHash,joaat32Hex(r.venueKey.replace(/^top_fun_/,'').replace(/_/g,'')));
    const level=['routea','routeb','routec'].map(joaat32Hex).indexOf(r.hashes[0])+1;
    assert.ok(level>=1);
    const venue=droneVenues.find(v=>v.key===r.venueKey);
    assert.ok(venue&&venue.missionKeys.includes(r.nativeKey));
    assert.ok(venue.checklist.flatMap(g=>g.items).some(i=>i.key===r.nativeKey&&i.level===level&&i.labelI18nKey===r.nativeKey.replace('native_race_','base.native_race_course_')));
    const title=p=>p.name.replace(/^Top Fun Drones - /i,'').trim().toLowerCase();
    assert.equal(title(pin),r.routeTitle.trim().toLowerCase());
    assert.equal(pins.filter(p=>p.c==='drone-races'&&title(p)===title(pin)).length,1);
    assert.ok([venue.x,venue.y,venue.z].every((v,i)=>Math.abs(v-r.venueXYZ[i])<.001));
    const ranked=droneVenues.map(v=>({v,d:Math.hypot(pin.wx-v.x,pin.wy-v.y)})).sort((a,b)=>a.d-b.d);
    assert.equal(ranked[0].v.key,r.venueKey);
    assert.ok(ranked[0].d<=21&&ranked[1].d>1000);
    }
  }else if(r.category==='kenton'){
    assert.deepEqual(r,kentonSupplement.get(r.id)); // independently audited explicit hash-keyed catalog identity
  }else if(r.kind==='stunt'&&r.category!=='base-jumps'){
    assert.deepEqual(r,stuntProof.get(r.id)); // independent exact source/stat/marker proof
  }else if(r.kind==='bottle'){
    assert.deepEqual(r,bottleProof.get(r.id)); // exact script/model/object/qualifier + native map identity
  }else if(watchSupplement.has(r.id)){
    assert.deepEqual(r,watchSupplement.get(r.id)); // verified exact watch variant supplement
  }else if(r.category.startsWith('cardset:')){
    assert.deepEqual(r,cardProof.get(r.id)); // independently audited exact FNV + variant identity
  }else if(['flamingos','meteorites'].includes(r.category)){
    assert.deepEqual(r,flamingoMeteoriteProof.get(r.id)); // audited native index and explicit existing identity
  }else{
    const placeId = scoopId(r.nativeKey);
    assert.ok(r.id===placeId||(precision.links[r.id]?.[0]===r.category&&precision.links[r.id]?.[1]===placeId),`Unproven source key ${r.id}`);
    // Independent reviewed precision data protects against a colliding FNV ID or changed coordinates.
    const xyz=precision.places[r.category]?.[placeId];
    if(xyz)assert.ok(xyz.every((v,i)=>Math.abs(v-r.xyz[i])<0.01),`Precision mismatch ${r.id}`);
  }
  if(families[r.kind])assert.ok(r.hashes.every(h=>families[r.kind].has(h)),`Unexpected ${r.kind} qualifier ${r.id}`);
  if(r.category==='book-swaps')assert.ok(families.books.has(r.hashes[0]));
  if(r.category==='street-art')assert.ok(families.street.has(r.hashes[0]));
  if(r.category==='playlists')assert.ok(oldHashes.includes(r.hashes[0]),`Playlist key outside historical game set ${r.id}`);
  if(r.status==='conflict')assert.ok(r.previousHash&&r.previousHash!==r.hashes[0],`Missing previous conflict hash ${r.id}`);
  if(r.previousHash){assert.ok(r.previousHash!==r.hashes[0]);assert.equal(r.status,'verified');assert.ok(r.review);}
  if(r.category==='book-swaps'||r.category==='street-art')assert.equal(pin.gh,r.hashes[0],`Physical metadata/current exact hash mismatch ${r.id}`);
  if(r.kind==='raceTrial')assert.equal(r.rule,'story000-highestmedal-2-3-4-only');
  if(r.kind==='pool')assert.equal(r.status,'candidate');
  if(r.kind==='meditation')assert.equal(r.rule,'story000-meditatedatspot-all-listed-true');
  if(r.category==='reading')assert.equal(r.scope,'title');
  const key=`${r.category}/${r.status}`;counts[key]=(counts[key]||0)+1;
}
const unique=(rows)=>new Set(rows.flatMap(r=>r.hashes)).size;
assert.equal(groupRows('bottle').length,6);assert.equal(unique(groupRows('bottle')),6);
assert.equal(groupRows('hoop').length,100);assert.equal(unique(groupRows('hoop')),100);
assert.equal(groupRows('stunt').length,397);assert.equal(unique(groupRows('stunt')),397);
assert.equal(groupRows('meditation').length,9);assert.equal(unique(groupRows('meditation')),17);
assert.equal(groupRows('pool').length,17);assert.equal(unique(groupRows('pool')),17);
assert.equal(groupRows('collection','reading').length,92);assert.equal(unique(groupRows('collection','reading')),27);
assert.equal(groupRows('collection','playlists').length,7);assert.equal(unique(groupRows('collection','playlists')),7);
assert.equal(groupRows('collection','murals').length,5);assert.equal(unique(groupRows('collection','murals')),5);
assert.equal(data.rows.filter(r=>r.status==='conflict').length,0);
assert.equal(data.rows.filter(r=>r.status==='verified').length,1174+482+6+3+372+11);
assert.deepEqual(groupRows('shootingRange'),require('../server/reviewed_shooting_range_links.json').rows);
assert.equal(groupRows('shootingRange').length,12);
assert.equal(data.rows.filter(r=>r.status==='candidate').length,38+1);
assert.equal(groupRows('collection','flamingos').length,125);
assert.equal(groupRows('collection','meteorites').length,312);
assert.equal(groupRows('collection','kenton').length,41);
const verifiedCollectibleClaims=new Map();
for(const r of data.rows.filter(r=>r.kind==='collection'&&r.status==='verified')){
  const h=r.hashes[0];
  if(!verifiedCollectibleClaims.has(h))verifiedCollectibleClaims.set(h,[]);
  verifiedCollectibleClaims.get(h).push(r);
}
for(const [hash,claims] of verifiedCollectibleClaims){
  if(claims.length>1)assert.ok(claims.every(r=>r.scope==='title'&&r.category===claims[0].category),`Duplicate physical-site hash without title scope ${hash}`);
}
const red=verifiedCollectibleClaims.get('44bcd3c2');
assert.equal(red.length,4);assert.ok(red.every(r=>r.category==='watches'&&r.scope==='title'));
for(const row of red){
  const i=places.watches.id.indexOf(row.id);
  assert.ok(i>=0&&places.watches.t[i].startsWith('B&G Ark Royal Quantum - Red - '));
  assert.equal(places.watches.h[i],'Check the safe while the resident is playing in VR. The pin marks the encounter.');
}
const elite=verifiedCollectibleClaims.get('b24d97bb');assert.equal(elite.length,1);
assert.equal(elite[0].id,'a8joqw');assert.equal(elite[0].scope,undefined);
const disputed=data.rows.find(r=>r.id==='1wkc8fd');
assert.equal(disputed.status,'candidate');assert.equal(disputed.hashes[0],'b24d97bb');
assert.equal(disputed.rule,'source-alias-conflicts-with-independently-verified-hideout-evidence');
assert.notEqual(pinById.get(disputed.id).gh,'b24d97bb','Candidate watch must not auto-credit verified warehouse hash');
assert.equal(data.rows.filter(r=>r.previousHash).length,116);
assert.equal(groupRows('raceTrial').length,13);assert.equal(unique(groupRows('raceTrial')),13);
assert.equal(groupRows('drone').length,42);assert.equal(new Set(groupRows('drone').map(r=>r.ownerHash+'/'+r.hashes[0])).size,42);
assert.match(data.source.routeLocale.sha256Utf8,/^[0-9a-f]{64}$/);
for (const [cat,family] of [['book-swaps',families.books],['street-art',families.street]]){
  const rows=groupRows('collection',cat);assert.equal(rows.length,family.size);assert.equal(unique(rows),family.size);
  assert.deepEqual(new Set(rows.map(r=>r.previousHash||r.hashes[0])),family);
}
const oldHoops=places.hoops, keyed=new Map(oldHoops.id.map((id,i)=>[id,oldHoops.k[i]]).filter(([,n])=>Number.isInteger(n)));
let previous=0;
for(const r of groupRows('hoop')) {
  const n=keyed.get(scoopId(r.nativeKey));
  if(n!==undefined){assert.equal(r.hashes[0],joaat32Hex('basketballhoop'+n),`Old hoop key conflict ${r.id}`);previous++;}
}
assert.equal(previous,46);
console.log(`PASS ${data.rows.length} reviewed pin records; ${previous} existing hoop links agree exactly; 54 additional hoop physical identities`);
console.table(counts);
