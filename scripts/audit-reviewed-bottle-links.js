'use strict';
// Independently check all six immutable fact tuples against current native markers,
// map precision and the save-stat dictionary. No game, actual saves or network.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {loadOverlayPinsCatalog,joaat32Hex}=require('../server/live_action_matcher');
const {bottles}=require('../server/place_positions');
const {bindReviewed,acceptsProgress}=require('../server/completion_links');
const d=require('../server/reviewed_bottle_links.json');
const root=path.resolve(__dirname,'..');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.equal(d.version,1);assert.equal(d.source.program,'530a87aa');
assert.equal(sha(path.join(root,d.source.map)),d.source.mapSha256);
const native=require('../dist/qa162/coords/native-messages-in-bottles.json')[0].markers;
const pins=loadOverlayPinsCatalog().filter(x=>x.c==='bottles');
const sourceFacts=[
  ['01','002','83aa51fe','04845f87','23647'],
  ['02','001','97f47a92','a506a081','39ee8'],
  ['03','004','252e94f4','b6c94406','c90a'],
  ['04','005','32e13059','61e99a44','1e171'],
  ['05','006','c28c4fc1','74533f17','1767c'],
  ['06','003','cee9e87c','8370dd52','413a2'],
];
assert.equal(d.rows.length,6);assert.equal(pins.length,6);assert.equal(native.length,6);
assert.equal(new Set(d.rows.map(r=>r.id)).size,6);
assert.equal(new Set(d.rows.map(r=>r.hashes[0])).size,6);
const statBase=fs.readFileSync(path.join(root,'vendor/gta6-hash-database/data/save/stat_bases.tsv'),'utf8').split(/\r?\n/);
const statQual=fs.readFileSync(path.join(root,'vendor/gta6-hash-database/data/save/stat_qualifiers.tsv'),'utf8').split(/\r?\n/);
assert.ok(statBase.some(line=>line.startsWith('66593d26\tfound\t')&&line.includes('\tbool\t')));
for(const [n,pid,obj,hash,ctor] of sourceFacts){
  const key='bottle_message_'+n,id='message-bottle-'+pid;
  const r=d.rows.find(x=>x.id===id),p=pins.find(x=>x.id===id),m=native.find(x=>x.key===key);
  assert.ok(r&&p&&m);
  assert.equal(r.nativeKey,key);assert.equal(r.model,'prop_am_excon_bottle_note_'+n+'a');
  assert.equal(r.objectKey,obj);assert.equal(r.constructor,ctor);assert.deepEqual(r.hashes,[hash]);
  assert.equal(r.ownerHash,joaat32Hex('story000'));assert.equal(r.baseHash,joaat32Hex('found'));
  assert.equal(r.title,p.name);assert.deepEqual(r.xyz,[p.wx,p.wy,p.wz]);
  assert.deepEqual(r.xyz,bottles[id].slice(2));
  assert.ok([m.x,m.y,m.z].every((v,i)=>Math.abs(v-r.xyz[i])<0.001));
  assert.ok(Math.hypot(...r.scriptXYZ.map((v,i)=>v-r.xyz[i]))<6); // corroboration only, never identity generation.
  const row=statQual.filter(line=>line.startsWith(hash+'\t'));
  assert.equal(row.length,1);assert.ok(row[0].includes('\tCollectible set\t'));
  assert.equal(r.status,'verified');assert.equal(r.rule,'story000-found-bool-exact-true');
  assert.equal(r.join,'exact-note-model-object-key-and-native-marker');
  assert.equal(acceptsProgress(hash,{category:'bottles'},'runtime_hook',false),false);
  assert.equal(acceptsProgress(hash,{category:'collectibles'},'save_parser',true),false);
  assert.equal(acceptsProgress(hash,{category:'bottles'},'save_parser',true),true);
  assert.equal(acceptsProgress('61f97681',{category:'bottles'},'save_parser',true),false);
  for(const delta of [{baseHash:'00000000'},{ownerHash:'00000000'},{model:'wrong'},{objectKey:'deadbeef'},{constructor:'000'},{hashes:['deadbeef']},{title:'wrong'},{xyz:[0,0,0]}]){
    assert.equal(bindReviewed(pins,[{...r,...delta}]).links.length,0);
  }
  const b=bindReviewed(pins,[r]);
  assert.equal(b.links.length,1);
  assert.equal(b.complete(r,new Map([[hash,{collected:true,category:'bottles',source:'runtime_hook'}]])),false);
  assert.equal(b.complete(r,new Map([[hash,{collected:true,category:'bottles',source:'save_parser'}]])),true);
  assert.equal(b.complete(r,new Map([[hash,{collected:false,category:'bottles',source:'save_parser'}]])),false);
}
assert.equal(bindReviewed(pins,d.rows).links.length,6);
console.log('PASS six exact individual bottle identities, independent base/qualifier records, 48 malformed row guards and save-only proof');
